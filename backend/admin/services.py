from ..auth.services import EMAIL_REGEX


def validate_user_data(data, is_update=False):
    if not isinstance(data, dict):
        return 'Datos requeridos'

    if not is_update or 'nombre' in data:
        name = data.get('nombre')
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 100:
            return 'Escribe un nombre de hasta 100 caracteres'
    if not is_update or 'correo' in data:
        email = data.get('correo')
        if not isinstance(email, str) or len(email) > 120 or not EMAIL_REGEX.fullmatch(email.strip()):
            return 'Correo inválido'
    if not is_update or ('password' in data and data.get('password') != ''):
        password = data.get('password')
        if not isinstance(password, str) or len(password) < 8 or len(password.encode('utf-8', errors='replace')) > 72:
            return 'La contraseña debe tener al menos 8 caracteres y hasta 72 bytes'
    if not is_update or 'rol' in data:
        if data.get('rol') not in ('admin', 'profesor', 'estudiante'):
            return 'Rol inválido. Debe ser admin, profesor o estudiante'
    return None
