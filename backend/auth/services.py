import re

EMAIL_REGEX = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')


def validate_registration(data):
    error = validate_login(data)
    if error:
        return error
    nombre = data.get('nombre')
    if not isinstance(nombre, str) or not 1 <= len(nombre.strip()) <= 100:
        return 'Escribe un nombre de hasta 100 caracteres'
    if len(data['password']) < 8:
        return 'La contraseña debe tener al menos 8 caracteres'
    if data.get('rol', 'estudiante') not in ('estudiante', 'profesor'):
        return 'Rol inválido para registro público. Solo estudiante o profesor.'
    return None


def validate_login(data):
    if not isinstance(data, dict):
        return 'Datos requeridos'
    correo = data.get('correo')
    if not isinstance(correo, str) or len(correo) > 120 or not EMAIL_REGEX.fullmatch(correo.strip()):
        return 'Formato de correo electrónico inválido'
    password = data.get('password')
    if not isinstance(password, str) or not password or len(password.encode('utf-8', errors='replace')) > 72:
        return 'La contraseña es requerida y admite hasta 72 bytes'
    return None
