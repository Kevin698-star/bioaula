import hmac

from flask import current_app, jsonify, request
from sqlalchemy.exc import IntegrityError
from flask_jwt_extended import create_access_token, jwt_required, get_jwt_identity
from . import auth_bp
from ..models.user import User
from ..extensions import db, limiter
from .services import validate_registration, validate_login


@auth_bp.route('/register', methods=['POST'])
@limiter.limit("12 per minute")
def register():
    data = request.get_json(silent=True)
    error = validate_registration(data)
    if error:
        return jsonify({'error': error}), 400

    correo_clean = data['correo'].strip().lower()
    if User.query.filter_by(correo=correo_clean).first():
        return jsonify({'error': 'El correo ya está registrado'}), 409

    rol = data.get('rol', 'estudiante')
    invite = current_app.config.get('TEACHER_INVITE_CODE', '')
    if rol == 'profesor' and not invite and current_app.config.get('GEMINI_API_KEY'):
        return jsonify({'error': 'Solicita una cuenta de profesor al administrador'}), 403
    if rol == 'profesor' and invite:
        provided = data.get('inviteCode')
        if not isinstance(provided, str) or not hmac.compare_digest(provided.encode(), invite.encode()):
            return jsonify({'error': 'Se requiere un código de invitación de profesor válido'}), 403

    user = User(
        nombre=data['nombre'].strip(),
        correo=correo_clean,
        rol=rol,
    )
    user.set_password(data['password'])

    db.session.add(user)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return jsonify({'error': 'El correo ya está registrado'}), 409

    token = create_access_token(identity=str(user.id))
    return jsonify({'token': token, 'user': user.to_dict()}), 201


@auth_bp.route('/login', methods=['POST'])
@limiter.limit("20 per minute")
def login():
    data = request.get_json(silent=True)
    error = validate_login(data)
    if error:
        return jsonify({'error': error}), 400

    user = User.query.filter_by(correo=data['correo'].strip().lower()).first()
    if not user or not user.check_password(data['password']):
        return jsonify({'error': 'Credenciales inválidas'}), 401

    token = create_access_token(identity=str(user.id))
    return jsonify({'token': token, 'user': user.to_dict()})


@auth_bp.route('/me', methods=['GET'])
@jwt_required()
def me():
    user_id = get_jwt_identity()
    user = db.session.get(User, int(user_id)) if user_id else None
    if not user:
        return jsonify({'error': 'Usuario no encontrado'}), 404
    return jsonify({'user': user.to_dict()})
