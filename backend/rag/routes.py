from ..extensions import limiter
from flask import current_app, request, jsonify
from flask_jwt_extended import get_jwt_identity
from ..auth.decorators import teacher_or_admin_required
from . import rag_bp


@rag_bp.route('/index-document', methods=['POST'])
@teacher_or_admin_required
@limiter.limit("12 per minute", key_func=get_jwt_identity)
def index_document():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({'error': 'Cuerpo de la petición inválido'}), 400

    document_id = data.get('document_id')
    text = data.get('text', '')

    if not isinstance(document_id, str) or not 1 <= len(document_id.strip()) <= 100:
        return jsonify({'error': 'document_id es requerido'}), 400
    if not isinstance(text, str) or not text.strip():
        return jsonify({'error': 'text es requerido'}), 400

    # Límite preventivo de seguridad: 2 MB de texto
    if len(text) > 2_000_000:
        text = text[:2_000_000]

    try:
        from .retrieval import index_document as _index
        chunks = _index(f"user:{get_jwt_identity()}:{document_id.strip()}", text)
        return jsonify({'chunks_indexados': chunks, 'document_id': document_id})
    except Exception:
        current_app.logger.exception('Error al indexar material')
        return jsonify({'error': 'No se pudo indexar el material'}), 500


@rag_bp.route('/search', methods=['POST'])
@teacher_or_admin_required
@limiter.limit("25 per minute", key_func=get_jwt_identity)
def search():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({'error': 'Cuerpo de la petición inválido'}), 400

    query = data.get('query', '')
    document_id = data.get('document_id')

    if not isinstance(query, str) or not 1 <= len(query.strip()) <= 200:
        return jsonify({'error': 'query es requerido'}), 400

    if not isinstance(document_id, str) or not 1 <= len(document_id.strip()) <= 100:
        return jsonify({'error': 'document_id es requerido'}), 400
    try:
        from .retrieval import search_document
        context = search_document(str(query).strip(), n_results=10, document_id=f"user:{get_jwt_identity()}:{document_id.strip()}")
        return jsonify({'context': context})
    except Exception:
        current_app.logger.exception('Error al buscar material')
        return jsonify({'error': 'No se pudo recuperar el material'}), 500
