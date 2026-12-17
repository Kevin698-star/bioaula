import json
from datetime import datetime, timezone
from flask import jsonify, request, send_file
from sqlalchemy.exc import IntegrityError
from flask_jwt_extended import jwt_required, get_jwt_identity
from . import quizzes_bp
from ..models.quiz import Quiz, QuizQuestion, QuizAttempt, QuizSubmission
from ..models.user import User
from ..extensions import db, limiter
from .services import assigned_questions, grade_answer, validate_quiz_data, validate_student


@quizzes_bp.route('', methods=['POST'])
@jwt_required()
def create_quiz():
    user_id = get_jwt_identity()
    profesor = db.session.get(User, int(user_id)) if user_id else None
    if not profesor or profesor.rol not in ('admin', 'profesor'):
        return jsonify({'error': 'Solo profesores y administradores pueden crear pruebas'}), 403

    data = request.get_json(silent=True)
    error = validate_quiz_data(data)
    if error:
        return jsonify({'error': error}), 400

    titulo = data.get('titulo') or data.get('topic', 'Sin título')
    nivel = data.get('nivel')
    num_q = data.get('numQ', len(data['banco']))
    bank_size = len(data['banco'])
    apoyo = data.get('apoyo')

    json_original = json.dumps(data, ensure_ascii=False)

    quiz = Quiz(
        titulo=titulo,
        profesor_id=profesor.id,
        json_original=json_original,
        nivel=nivel,
        num_q=num_q,
        bank_size=bank_size,
        apoyo=apoyo,
    )
    db.session.add(quiz)
    db.session.flush()

    for q_data in data['banco']:
        kind = q_data.get('tipo', 'multiple')
        stored = q_data['opciones'] if kind == 'multiple' else {
            key: q_data[key] for key in ('tipo', 'opciones', 'correcta', 'terminos') if key in q_data
        }
        question = QuizQuestion(
            quiz_id=quiz.id,
            pregunta=q_data['pregunta'],
            opciones=json.dumps(stored, ensure_ascii=False),
            respuesta_correcta=q_data['correcta'] if kind == 'multiple' else -1,
            explicacion=q_data.get('explicacion', ''),
            subtema=q_data.get('subtema', ''),
        )
        db.session.add(question)

    db.session.commit()

    return jsonify({'quiz': quiz.to_dict(include_questions=True)}), 201


@quizzes_bp.route('', methods=['GET'])
@jwt_required()
def list_quizzes():
    user_id = get_jwt_identity()
    profesor = db.session.get(User, int(user_id)) if user_id else None
    if not profesor:
        return jsonify({'error': 'Usuario no encontrado'}), 404

    if profesor.rol == 'admin':
        quizzes = Quiz.query.order_by(Quiz.fecha_creacion.desc()).all()
    else:
        quizzes = Quiz.query.filter_by(profesor_id=profesor.id)\
            .order_by(Quiz.fecha_creacion.desc()).all()

    return jsonify({'quizzes': [q.to_dict() for q in quizzes]})


@quizzes_bp.route('/<int:quiz_id>', methods=['GET'])
@jwt_required()
def get_quiz(quiz_id):
    user_id = get_jwt_identity()
    profesor = db.session.get(User, int(user_id)) if user_id else None
    if not profesor:
        return jsonify({'error': 'Usuario no encontrado'}), 404

    quiz = db.session.get(Quiz, quiz_id)
    if not quiz:
        return jsonify({'error': 'Prueba no encontrada'}), 404

    if profesor.rol != 'admin' and quiz.profesor_id != profesor.id:
        return jsonify({'error': 'No tienes acceso a esta prueba'}), 403

    return jsonify({'quiz': quiz.to_dict(include_questions=True)})


@quizzes_bp.route('/<int:quiz_id>/start', methods=['POST'])
@limiter.limit("40 per minute")
def start_attempt(quiz_id):
    quiz = db.session.get(Quiz, quiz_id)
    if not quiz or not quiz.questions:
        return jsonify({'error': 'Prueba no encontrada o vacía'}), 404
    data = request.get_json(silent=True)
    error = validate_student(data)
    if error:
        return jsonify({'error': error}), 400
    questions = assigned_questions(quiz, data['documento'].strip())
    return jsonify({'preguntas': [q.to_public_dict() for q in questions]})


@quizzes_bp.route('/<int:quiz_id>/submit', methods=['POST'])
@limiter.limit("40 per minute")
def submit_attempt(quiz_id):
    quiz = db.session.get(Quiz, quiz_id)
    if not quiz or not quiz.questions:
        return jsonify({'error': 'Prueba no encontrada o vacía'}), 404
    data = request.get_json(silent=True)
    error = validate_student(data)
    if error:
        return jsonify({'error': error}), 400

    doc_clean = data['documento'].strip()
    nombre_clean = data['nombre'].strip()
    assigned = {q.id: q for q in assigned_questions(quiz, doc_clean)}
    answers = data.get('respuestas')
    if not isinstance(answers, list) or len(answers) != len(assigned):
        return jsonify({'error': 'Responde todas las preguntas asignadas'}), 400

    evaluated_respuestas = []
    seen = set()
    score = 0
    for item in answers:
        if not isinstance(item, dict):
            return jsonify({'error': 'Respuesta inválida'}), 400
        qid = item.get('question_id', item.get('id'))
        if qid is None and isinstance(item.get('pregunta'), str):
            matches = [q.id for q in assigned.values() if q.pregunta == item['pregunta'].strip()]
            qid = matches[0] if len(matches) == 1 else None
        if type(qid) is not int or qid not in assigned or qid in seen:
            return jsonify({'error': 'Pregunta no asignada o repetida'}), 400
        seen.add(qid)

        question = assigned[qid].to_dict()
        selected = item.get('selected')
        valid, is_correct = grade_answer(question, selected)
        if not valid:
            return jsonify({'error': 'La respuesta no tiene el formato esperado'}), 400
        score += int(is_correct)
        evaluated_respuestas.append({
            'question_id': qid,
            'tipo': question['tipo'],
            'pregunta': question['pregunta'],
            'opciones': question['opciones'],
            'terminos': question.get('terminos', []),
            'selected': selected,
            'correct': question['correcta'],
            'is_correct': is_correct,
            'subtema': question['subtema'],
            'explicacion': question['explicacion'],
        })

    total = len(evaluated_respuestas)
    pct = round((score / total) * 100) if total > 0 else 0

    def response(attempt, status):
        return jsonify({
            'attempt': attempt.to_dict(include_details=False),
            'evaluated': [
                {key: value for key, value in answer.items() if key not in ('correct', 'explicacion')}
                for answer in evaluated_respuestas
            ],
        }), status

    def existing_response():
        attempt = QuizAttempt.query.filter_by(quiz_id=quiz_id, documento_estudiante=doc_clean).first()
        if attempt is None:
            return None
        stored = json.loads(attempt.respuestas or '[]')
        previous = {answer.get('question_id'): answer.get('selected') for answer in stored}
        submitted = {answer['question_id']: answer['selected'] for answer in evaluated_respuestas}
        if attempt.nombre_estudiante == nombre_clean and previous == submitted:
            return response(attempt, 200)
        return jsonify({'error': 'Ya se registró un intento con este documento'}), 409

    duplicate = existing_response()
    if duplicate is not None:
        return duplicate

    attempt = QuizAttempt(
        quiz_id=quiz.id,
        nombre_estudiante=nombre_clean,
        documento_estudiante=doc_clean,
        puntaje=score,
        total_preguntas=total,
        porcentaje=pct,
        respuestas=json.dumps(evaluated_respuestas, ensure_ascii=False),
    )
    db.session.add(QuizSubmission(quiz_id=quiz_id, documento=doc_clean))
    db.session.add(attempt)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        duplicate = existing_response()
        if duplicate is not None:
            return duplicate
        raise

    return response(attempt, 201)


@quizzes_bp.route('/<int:quiz_id>/attempts', methods=['GET'])
@jwt_required()
def list_attempts(quiz_id):
    user_id = get_jwt_identity()
    profesor = db.session.get(User, int(user_id)) if user_id else None
    if not profesor:
        return jsonify({'error': 'Usuario no encontrado'}), 404

    quiz = db.session.get(Quiz, quiz_id)
    if not quiz:
        return jsonify({'error': 'Prueba no encontrada'}), 404

    if profesor.rol != 'admin' and quiz.profesor_id != profesor.id:
        return jsonify({'error': 'No tienes acceso a esta prueba'}), 403

    return jsonify({'attempts': [a.to_dict() for a in quiz.attempts]})


@quizzes_bp.route('/<int:quiz_id>/report', methods=['GET'])
@jwt_required()
def download_report(quiz_id):
    user_id = get_jwt_identity()
    profesor = db.session.get(User, int(user_id)) if user_id else None
    if not profesor:
        return jsonify({'error': 'Usuario no encontrado'}), 404

    quiz = db.session.get(Quiz, quiz_id)
    if not quiz:
        return jsonify({'error': 'Prueba no encontrada'}), 404

    if profesor.rol != 'admin' and quiz.profesor_id != profesor.id:
        return jsonify({'error': 'No tienes acceso a esta prueba'}), 403

    from ..reports.analytics_service import get_quiz_report_data
    from ..reports.pdf_generator import generate_report

    report_data = get_quiz_report_data(quiz)
    pdf_buffer = generate_report(report_data)

    safe_title = quiz.titulo.replace('/', '_').replace('\\', '_').replace(' ', '_')[:50]
    today = datetime.now().strftime('%Y%m%d')
    filename = f'Informe_{safe_title}_{today}.pdf'

    return send_file(
        pdf_buffer,
        mimetype='application/pdf',
        as_attachment=True,
        download_name=filename,
    )
