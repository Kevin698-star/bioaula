def test_create_and_public_quiz_security(client, teacher_auth):
    # Crear prueba como profesor
    quiz_payload = {
        'titulo': 'Genética Mendeliana',
        'nivel': 'bachillerato',
        'numQ': 2,
        'bankSize': 2,
        'apoyo': 'Material de apoyo sobre las leyes de Mendel.',
        'banco': [
            {
                'pregunta': '¿Cuál es la primera ley de Mendel?',
                'opciones': ['Uniformidad', 'Segregación', 'Independencia', 'Dominancia incompleta'],
                'correcta': 0,
                'explicacion': 'La primera ley es la ley de la uniformidad de los híbridos de la primera generación.',
                'subtema': 'Leyes de Mendel',
            },
            {
                'pregunta': '¿Qué es un alelo recesivo?',
                'opciones': ['Se expresa en heterocigoto', 'Solo se expresa en homocigosis', 'Es dominante', 'No existe'],
                'correcta': 1,
                'explicacion': 'Un alelo recesivo se enmascara en presencia de un dominante.',
                'subtema': 'Conceptos básicos',
            }
        ]
    }
    create_res = client.post('/api/quizzes', json=quiz_payload, headers=teacher_auth)
    assert create_res.status_code == 201
    quiz_id = create_res.get_json()['quiz']['id']

    # Consultar como estudiante en el endpoint público
    pub_res = client.get(f'/api/public/quizzes/{quiz_id}')
    assert pub_res.status_code == 200
    pub_data = pub_res.get_json()

    assert pub_data['titulo'] == 'Genética Mendeliana'
    assert len(pub_data['banco']) == 2

    # VERIFICACIÓN CRÍTICA DE SEGURIDAD:
    # Las respuestas correctas y explicaciones previas NO deben estar en el JSON público
    for q in pub_data['banco']:
        assert 'correcta' not in q, "¡Fuga de seguridad! 'correcta' encontrada en endpoint público"
        assert 'explicacion' not in q, "¡Fuga de seguridad! 'explicacion' encontrada en endpoint público"


def test_submit_attempt_server_side_grading(client, teacher_auth):
    # Crear prueba
    create_res = client.post('/api/quizzes', json={
        'titulo': 'Ecología Básica',
        'banco': [
            {
                'pregunta': '¿Qué es un productor primario?',
                'opciones': ['Autótrofo', 'Heterótrofo', 'Descomponedor', 'Carroñero'],
                'correcta': 0,
                'explicacion': 'Los autótrofos generan su propio alimento.',
                'subtema': 'Cadenas tróficas',
            }
        ]
    }, headers=teacher_auth)
    quiz_id = create_res.get_json()['quiz']['id']

    # Estudiante intenta hacer trampa enviando selected=1 pero mintiendo con correct=1
    cheating_submission = {
        'nombre': 'Estudiante Tramposo',
        'documento': '12345678',
        'respuestas': [
            {
                'pregunta': '¿Qué es un productor primario?',
                'selected': 1, # INCORRECTO (la correcta es 0)
                'correct': 1,  # Falso intento de trampa
            }
        ]
    }

    sub_res = client.post(f'/api/quizzes/{quiz_id}/submit', json=cheating_submission)
    assert sub_res.status_code == 201
    result = sub_res.get_json()

    # El servidor debió evaluar contra la base de datos: puntaje 0, no 1
    assert result['attempt']['puntaje'] == 0
    assert result['attempt']['porcentaje'] == 0
    assert result['evaluated'][0]['is_correct'] is False
    assert 'correct' not in result['evaluated'][0]
    assert 'explicacion' not in result['evaluated'][0]


def test_submit_attempt_deduplication(client, teacher_auth):
    create_res = client.post('/api/quizzes', json={
        'titulo': 'Célula',
        'banco': [
            {
                'pregunta': '¿Función de la mitocondria?',
                'opciones': ['ATP', 'Fotosíntesis', 'Mitosis', 'Digestión'],
                'correcta': 0,
                'subtema': 'Organelos',
            }
        ]
    }, headers=teacher_auth)
    quiz_id = create_res.get_json()['quiz']['id']

    # Primer intento
    client.post(f'/api/quizzes/{quiz_id}/submit', json={
        'nombre': 'Laura Gómez',
        'documento': '98765432',
        'respuestas': [{'selected': 1, 'pregunta': '¿Función de la mitocondria?'}]
    })

    # Segundo intento del mismo documento
    response = client.post(f'/api/quizzes/{quiz_id}/submit', json={
        'nombre': 'Laura Gómez',
        'documento': '98765432',
        'respuestas': [{'selected': 0, 'pregunta': '¿Función de la mitocondria?'}]
    })
    assert response.status_code == 409

    # Verificar que en los intentos registrados solo hay 1 fila para ese estudiante
    attempts_res = client.get(f'/api/quizzes/{quiz_id}/attempts', headers=teacher_auth)
    attempts = attempts_res.get_json()['attempts']
    assert len(attempts) == 1
    assert attempts[0]['puntaje'] == 0


def test_mixed_quiz_assignment_and_grading(client, teacher_auth):
    banco = [
        {'tipo': 'multiple', 'pregunta': '¿Cuál es el pigmento?', 'opciones': ['Clorofila', 'Glucosa'], 'correcta': 0},
        {'tipo': 'verdadero_falso', 'pregunta': 'Las plantas respiran.', 'opciones': ['Verdadero', 'Falso'], 'correcta': 0},
        {'tipo': 'unir', 'pregunta': 'Relaciona los conceptos.', 'terminos': ['Raíz', 'Hoja'],
         'opciones': ['Fotosíntesis', 'Absorción'], 'correcta': [1, 0]},
        {'tipo': 'completar', 'pregunta': 'La molécula energética es ___.', 'correcta': ['ATP', 'adenosín trifosfato']},
        {'tipo': 'multiple', 'pregunta': '¿Qué gas se libera?', 'opciones': ['Oxígeno', 'Nitrógeno'], 'correcta': 0},
    ]
    response = client.post('/api/quizzes', json={
        'titulo': 'Biología vegetal', 'numQ': 4, 'banco': banco,
    }, headers=teacher_auth)
    assert response.status_code == 201
    quiz = response.get_json()['quiz']
    path = f"/api/quizzes/{quiz['id']}"
    student = {'nombre': 'Ana', 'documento': '123456789'}
    questions = client.post(f'{path}/start', json=student).get_json()['preguntas']
    assert {q['tipo'] for q in questions} == {'multiple', 'verdadero_falso', 'unir', 'completar'}
    assert all('correcta' not in q and 'explicacion' not in q for q in questions)

    by_type = {'multiple': 0, 'verdadero_falso': 0, 'unir': [1, 0], 'completar': '  ADENOSIN   TRIFOSFATO  '}
    answers = [{'question_id': q['id'], 'selected': by_type[q['tipo']]} for q in questions]
    assert client.post(f'{path}/submit', json={**student, 'respuestas': answers[:-1]}).status_code == 400
    assert client.post(f'{path}/submit', json={
        **student, 'respuestas': [answers[0], answers[0], *answers[2:]],
    }).status_code == 400
    unassigned = next(q['id'] for q in quiz['banco'] if q['id'] not in {i['question_id'] for i in answers})
    assert client.post(f'{path}/submit', json={
        **student, 'respuestas': [{'question_id': unassigned, 'selected': 0}, *answers[1:]],
    }).status_code == 400
    payload = {**student, 'respuestas': answers}
    submitted = client.post(f'{path}/submit', json=payload)
    assert submitted.status_code == 201
    assert submitted.get_json()['attempt']['puntaje'] == 4
    assert client.post(f'{path}/submit', json=payload).status_code == 200
    attempts = client.get(f'{path}/attempts', headers=teacher_auth).get_json()['attempts']
    assert len(attempts) == 1
    assert attempts[0]['subtemas']['General'] == {'ok': 4, 'total': 4}
