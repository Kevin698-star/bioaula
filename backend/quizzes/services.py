import hmac
import random
import re
import unicodedata

from flask import current_app


QUESTION_TYPES = ('multiple', 'verdadero_falso', 'unir', 'completar')


def valid_text(value, limit):
    return isinstance(value, str) and 0 < len(value.strip()) <= limit and len(value) <= limit


def normalize_answer(value):
    normalized = unicodedata.normalize('NFKD', value.casefold())
    plain = ''.join(char for char in normalized if not unicodedata.combining(char))
    return ' '.join(plain.split())


def validate_quiz_data(data):
    if not isinstance(data, dict) or not valid_text(data.get('titulo') or data.get('topic'), 200):
        return 'El título es requerido y admite hasta 200 caracteres'
    banco = data.get('banco')
    if not isinstance(banco, list) or not 1 <= len(banco) <= 100:
        return 'El banco debe contener entre 1 y 100 preguntas'
    num_q = data.get('numQ', len(banco))
    if type(num_q) is not int or not 1 <= num_q <= len(banco):
        return 'La cantidad de preguntas por estudiante supera el tamaño del banco'
    for key, limit in (('nivel', 50), ('apoyo', 20000)):
        if data.get(key) is not None and (not isinstance(data[key], str) or len(data[key]) > limit):
            return f'Valor inválido para {key}'
    for i, q in enumerate(banco, 1):
        if not isinstance(q, dict) or not valid_text(q.get('pregunta'), 1500):
            return f'La pregunta {i} no tiene un enunciado válido'
        for key, limit in (('explicacion', 1500), ('subtema', 100)):
            if key in q and (not isinstance(q[key], str) or len(q[key]) > limit):
                return f'Valor inválido para {key} en la pregunta {i}'
        if not valid_question(q):
            return f'Revisa el formato y la respuesta de la pregunta {i}'
    return None


def valid_question(q):
    kind = q.get('tipo', 'multiple')
    options = q.get('opciones')
    answer = q.get('correcta')
    if kind in ('multiple', 'verdadero_falso'):
        return (
            isinstance(options, list) and 2 <= len(options) <= 8
            and all(valid_text(option, 500) for option in options)
            and len({normalize_answer(option) for option in options}) == len(options)
            and (kind == 'multiple' or options == ['Verdadero', 'Falso'])
            and type(answer) is int and 0 <= answer < len(options)
        )
    if kind == 'completar':
        return (
            q['pregunta'].count('___') == 1 and isinstance(answer, list)
            and 1 <= len(answer) <= 6 and all(valid_text(a, 160) for a in answer)
        )
    if kind == 'unir':
        terms = q.get('terminos')
        return (
            isinstance(terms, list) and isinstance(options, list) and isinstance(answer, list)
            and 2 <= len(terms) == len(options) == len(answer) <= 6
            and all(valid_text(item, 250) for item in terms + options)
            and len({normalize_answer(item) for item in terms}) == len(terms)
            and len({normalize_answer(item) for item in options}) == len(options)
            and all(type(index) is int for index in answer)
            and sorted(answer) == list(range(len(options)))
        )
    return False


def validate_student(data):
    if not isinstance(data, dict) or not valid_text(data.get('nombre'), 100):
        return 'Escribe el nombre del estudiante (máximo 100 caracteres)'
    doc = data.get('documento')
    if not isinstance(doc, str) or not re.fullmatch(r'[0-9]{5,15}', doc.strip()):
        return 'El documento debe tener entre 5 y 15 dígitos'
    return None


def assigned_questions(quiz, document):
    seed = hmac.digest(
        current_app.config['SECRET_KEY'].encode(), f'{quiz.id}:{document}'.encode(), 'sha256'
    )
    bank = list(quiz.questions)
    random.Random(seed).shuffle(bank)
    count = min(quiz.num_q or len(bank), len(bank))
    selected = {}
    for field in ('tipo', 'subtema'):
        seen = set()
        for question in bank:
            value = question.to_public_dict()[field]
            if value not in seen and value:
                selected[question.id] = question
                seen.add(value)
            if len(selected) == count:
                return list(selected.values())
    for question in bank:
        selected[question.id] = question
        if len(selected) == count:
            break
    return list(selected.values())


def grade_answer(question, selected):
    kind = question['tipo']
    correct = question['correcta']
    if kind == 'completar':
        valid = valid_text(selected, 160)
        return valid, valid and normalize_answer(selected) in {normalize_answer(a) for a in correct}
    if kind == 'unir':
        valid = (
            isinstance(selected, list) and len(selected) == len(correct)
            and all(type(index) is int for index in selected)
            and sorted(selected) == list(range(len(correct)))
        )
        return valid, valid and selected == correct
    valid = type(selected) is int and 0 <= selected < len(question['opciones'])
    return valid, valid and selected == correct
