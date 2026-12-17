from io import BytesIO

import qrcode
from flask import Blueprint, jsonify, send_file, url_for
from .models.quiz import Quiz
from .extensions import db

public_bp = Blueprint('public', __name__)


@public_bp.route('/api/public/quizzes/<int:quiz_id>')
def get_public_quiz(quiz_id):
    quiz = db.session.get(Quiz, quiz_id)
    if not quiz:
        return jsonify({'error': 'Prueba no encontrada'}), 404

    # Retorna las preguntas de forma segura usando to_public_dict (sin 'correcta' ni 'explicacion')
    return jsonify(quiz.to_public_dict())


@public_bp.route('/api/public/quizzes/<int:quiz_id>/qr.png')
def public_quiz_qr(quiz_id):
    if db.session.get(Quiz, quiz_id) is None:
        return jsonify({'error': 'Prueba no encontrada'}), 404
    link = url_for('shared_quiz', quiz_id=quiz_id, _external=True)
    image = qrcode.make(link, box_size=6, border=4)
    output = BytesIO()
    image.save(output, format='PNG')
    output.seek(0)
    return send_file(output, mimetype='image/png', max_age=300)
