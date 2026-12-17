# BioAula

**Plataforma educativa con Inteligencia Artificial para generación automática de evaluaciones, análisis de resultados y gestión académica.**

Los profesores suben material de clase, la IA genera bancos de preguntas únicos para cada estudiante, analiza el desempeño del grupo y produce informes pedagógicos.

---

## Características

### Autenticación y Roles
- Autenticación mediante **JWT** (JSON Web Tokens) con 24 horas de expiración
- Tres roles con permisos diferenciados:
  - **Admin** — gestión de usuarios, dashboard global del sistema
  - **Profesor** — crear pruebas, ver estadísticas, descargar informes
  - **Estudiante** — resolver pruebas asignadas, ver retroalimentación

### Gestión de Usuarios
- Panel administrativo con dashboard de métricas del sistema
- CRUD completo de usuarios (crear, editar, eliminar)
- Validaciones: correo único, contraseña mínima 8 caracteres, roles válidos
- Protección: un admin no puede eliminarse a sí mismo

### Gestión de Pruebas
- Generación automática de bancos de preguntas mediante **el proveedor de IA configurado**
- Formatos combinables: selección múltiple, verdadero o falso, unir conceptos y completar
- Cada evaluación compartida asigna una selección por documento y prioriza la variedad de formatos
- Persistencia en base de datos SQLite (preparado para PostgreSQL)
- Compartición mediante enlaces públicos o código QR
- Soporta material de entrada: texto, PDF, DOCX, TXT, imágenes, URLs de YouTube

### Evaluaciones
- Registro automático de intentos de estudiantes
- Un intento registrado por documento en cada evaluación compartida
- Resultados individuales por subtema. La vista de práctica puede generar retroalimentación con una clave de Gemini
- Material de estudio generado automáticamente para cada tema

### Estadísticas e Informes
- Estadísticas automáticas del grupo: promedio, máximo, mínimo, aprobados
- Mapa de calor por subtemas para identificar áreas débiles
- Recomendaciones pedagógicas generadas por IA para el profesor
- Informes PDF descargables con: portada, tabla de estudiantes, preguntas difíciles

### RAG (Retrieval-Augmented Generation)
- Indexación semántica del material de estudio para reducir el texto enviado a Gemini
- **Chunking** automático del texto en fragmentos de ~500 caracteres con solapamiento
- **Embeddings** generados con Sentence Transformers (`all-MiniLM-L6-v2`) o **Ollama** (`nomic-embed-text`)
- Almacenamiento en **ChromaDB** con persistencia en disco
- Recuperación de los 10 fragmentos más relevantes para cada consulta
- Fallback automático al documento completo si RAG no está disponible

---

## Arquitectura

### Arquitectura General

```mermaid
graph TB
    subgraph Usuarios
        P[Profesor]
        A[Administrador]
        E[Estudiante]
    end

    subgraph Frontend["Frontend (Navegador)"]
        SPA["SPA · main.js"]
        UI["index.html + styles.css"]
        GEMINI["callGemini() → Gemini 2.5 Flash API"]
    end

    subgraph Backend["Backend (Flask)"]
        FA["App Factory<br/>create_app()"]
        AUTH["Auth Blueprint<br/>/api/auth"]
        QUIZ["Quizzes Blueprint<br/>/api/quizzes"]
        ADMIN["Admin Blueprint<br/>/api/admin"]
        RAG["RAG Blueprint<br/>/api/rag"]
        PUBLIC["Public Blueprint<br/>/api/public"]
    end

    subgraph Almacenamiento
        DB[("SQLite / PostgreSQL<br/>bioaula.db")]
        CHROMA[("ChromaDB<br/>data/chroma/")]
    end

    P -->|"Sube material"| SPA
    SPA -->|"Indexa + busca"| RAG
    SPA -->|"Construye prompts"| FA
    SPA -->|"Llama directamente"| GEMINI
    GEMINI -->|"Genera preguntas"| SPA
    SPA -->|"Guarda prueba"| QUIZ
    QUIZ --> DB
    RAG --> CHROMA
    E -->|"Resuelve prueba"| PUBLIC
    E -->|"Envía intento"| QUIZ
    PUBLIC --> DB
    A -->|"Gestiona"| ADMIN
    ADMIN --> DB
    FA -->|"Sirve"| UI
```

### Flujo RAG

```mermaid
flowchart LR
    DOC[Documento completo] --> CHUNK[Chunking<br/>~500 chars · overlap 100]
    CHUNK --> EMBED[Embeddings<br/>Sentence Transformers / Ollama]
    EMBED --> STORE[ChromaDB<br/>bioaula_materials]
    QUERY[Consulta: tema] --> QEMBED[Embedding de consulta]
    QEMBED --> RETRIEVE[Recuperación<br/>Top 10 chunks]
    RETRIEVE --> CONTEXT[Contexto relevante]
    CONTEXT --> PROMPT[Construcción de prompt]
    PROMPT --> GEMINI[Gemini 2.5 Flash]
    GEMINI --> QUESTIONS[Banco de preguntas]
    STORE -.-> PERSIST[Persistencia<br/>data/chroma/]
```

### Flujo de Generación de Pruebas

```mermaid
sequenceDiagram
    participant P as Profesor
    participant FE as Frontend
    participant RAG as RAG API
    participant BE as Backend
    participant G as Gemini API

    P->>FE: Sube material + configura
    FE->>RAG: POST /api/rag/index-document
    RAG->>RAG: Chunking + Embeddings
    RAG->>RAG: Almacenar en ChromaDB
    FE->>RAG: POST /api/rag/search (topic)
    RAG->>RAG: Búsqueda semántica
    RAG-->>FE: Contexto relevante
    FE->>BE: POST /api/build-prompts
    BE-->>FE: Prompts optimizados
    FE->>G: callGemini(prompt, system)
    G-->>FE: JSON con preguntas
    FE->>FE: parseQuizJSON() · 6 estrategias
    FE->>BE: POST /api/quizzes (persistir)
    FE-->>P: Vista previa + enlace compartible
```

---

## Estructura del Proyecto

```
bioaula/
├── app.py                          # Punto de entrada Flask + rutas principales
├── requirements.txt                # Dependencias Python
├── bioaula.db                      # Base de datos SQLite (auto-creada)
│
├── backend/
│   ├── __init__.py                 # Fábrica de aplicación (create_app)
│   ├── config.py                   # Configuración (SECRET_KEY, DB, JWT)
│   ├── extensions.py               # Extensiones Flask (SQLAlchemy, JWT, Bcrypt)
│   ├── public.py                   # Endpoint público de quizzes
│   │
│   ├── auth/                       # Autenticación JWT
│   │   ├── __init__.py
│   │   ├── routes.py               # POST /register, /login, GET /me
│   │   ├── services.py             # Validación de registro/login
│   │   └── decorators.py           # @admin_required
│   │
│   ├── admin/                      # Panel de administración
│   │   ├── __init__.py
│   │   ├── routes.py               # CRUD usuarios + dashboard
│   │   └── services.py             # Validación de datos de usuario
│   │
│   ├── quizzes/                    # Gestión de pruebas
│   │   ├── __init__.py
│   │   ├── routes.py               # CRUD quizzes + submit + reporte PDF
│   │   └── services.py             # Validación de quizzes/intentos
│   │
│   ├── models/
│   │   ├── __init__.py
│   │   ├── user.py                 # Modelo Usuario (usuarios)
│   │   └── quiz.py                 # Modelos Quiz, QuizQuestion, QuizAttempt
│   │
│   ├── rag/                        # Sistema RAG
│   │   ├── __init__.py
│   │   ├── routes.py               # POST /index-document, /search
│   │   ├── chunking.py             # División de texto en fragmentos
│   │   ├── embeddings.py           # Embeddings (Ollama / Sentence Transformers)
│   │   ├── retrieval.py            # Indexación y búsqueda
│   │   └── vector_store.py         # Cliente ChromaDB
│   │
│   └── reports/                    # Generación de informes
│       ├── __init__.py
│       ├── analytics_service.py    # Agregación de datos estadísticos
│       └── pdf_generator.py        # Generación de PDF con ReportLab
│
├── data/
│   └── chroma/                     # Persistencia de ChromaDB
│
├── static/
│   ├── css/
│   │   └── styles.css              # 1159 líneas — tema oscuro, diseño completo
│   │
│   └── js/
│       ├── main.js                 # Punto de entrada, API global window.BioAula
│       ├── state.js                # Estado global + llamada a Gemini
│       ├── ui.js                   # Navegación, toast, utilidades visuales
│       ├── files.js                # Carga de archivos, drag & drop
│       ├── quiz-generator.js       # Generación de pruebas con RAG
│       ├── quiz-player.js          # Flujo del estudiante
│       ├── stats.js                # Estadísticas, informes PDF
│       ├── admin.js                # Panel administrativo
│       ├── auth.js                 # Helpers de autenticación
│       └── permissions.js          # Control de acceso por rol
│
└── templates/
    ├── index.html                  # SPA principal (377 líneas)
    ├── login.html                  # Página de inicio de sesión
    └── register.html               # Página de registro
```

---

## API

### Autenticación (`/api/auth`)

| Método | Endpoint | Auth | Descripción |
|--------|----------|------|-------------|
| `POST` | `/api/auth/register` | — | Registrar usuario (nombre, correo, password, rol) |
| `POST` | `/api/auth/login` | — | Iniciar sesión (correo, password) → token + user |
| `GET` | `/api/auth/me` | JWT | Obtener información del usuario actual |

### Pruebas (`/api/quizzes`)

| Método | Endpoint | Auth | Descripción |
|--------|----------|------|-------------|
| `POST` | `/api/quizzes` | JWT | Crear nueva prueba con preguntas |
| `GET` | `/api/quizzes` | JWT | Listar pruebas (propias o todas si admin) |
| `GET` | `/api/quizzes/:id` | JWT | Obtener prueba con preguntas |
| `POST` | `/api/quizzes/:id/start` | — | Obtener preguntas asignadas |
| `POST` | `/api/quizzes/:id/submit` | — | Enviar intento de estudiante |
| `GET` | `/api/quizzes/:id/attempts` | JWT | Listar intentos de una prueba |
| `GET` | `/api/quizzes/:id/report` | JWT | Descargar informe PDF |

### Público (`/api/public`)

| Método | Endpoint | Auth | Descripción |
|--------|----------|------|-------------|
| `GET` | `/api/public/quizzes/:id` | — | Obtener datos públicos de una prueba |
| `GET` | `/api/public/quizzes/:id/qr.png` | — | Código QR de la evaluación |

### Administración (`/api/admin`)

| Método | Endpoint | Auth | Descripción |
|--------|----------|------|-------------|
| `GET` | `/api/admin/dashboard` | Admin | Estadísticas del sistema (usuarios, pruebas, intentos) |
| `GET` | `/api/admin/users` | Admin | Listar todos los usuarios |
| `POST` | `/api/admin/users` | Admin | Crear nuevo usuario |
| `PUT` | `/api/admin/users/:id` | Admin | Editar usuario |
| `DELETE` | `/api/admin/users/:id` | Admin | Eliminar usuario (no a sí mismo) |

### RAG (`/api/rag`)

| Método | Endpoint | Auth | Descripción |
|--------|----------|------|-------------|
| `POST` | `/api/rag/index-document` | Profesor/Admin | Indexar documento (document_id + text) |
| `POST` | `/api/rag/search` | Profesor/Admin | Búsqueda semántica (query + document_id) |

### Utilidades (`app.py`)

| Método | Endpoint | Auth | Descripción |
|--------|----------|------|-------------|
| `POST` | `/api/validate-key` | — | Validar formato de API Key de Gemini |
| `POST` | `/api/parse-file` | — | Extraer texto de archivos (TXT, MD, CSV) |
| `POST` | `/api/build-prompts` | — | Construir prompts para Gemini con material |
| `POST` | `/api/execute-gemini` | Profesor/Admin | Generar con la clave del servidor |
| `POST` | `/api/generate-ai` | Clave personal | Generar con un proveedor predefinido |
| `POST` | `/api/teacher-analysis-prompt` | — | Prompt de análisis pedagógico para profesor |
| `POST` | `/api/student-feedback-prompt` | — | Prompt de retroalimentación para estudiante |

---

## Instalación

### Requisitos
- Python 3.10+
- Node.js (opcional, solo para desarrollo)

### Pasos

```bash


# 1. Crear entorno virtual
python -m venv venv

# 2. Activar entorno virtual
# Windows:
venv\Scripts\activate
# macOS / Linux:
source venv/bin/activate

# 3. Instalar dependencias
pip install -r requirements.txt

# 4. Crear archivo .env desde la plantilla
# Windows (PowerShell): Copy-Item .env.example .env
# macOS / Linux:
cp .env.example .env

# 5. Ejecutar suite de pruebas
pytest

# 6. Iniciar el servidor
python app.py

# 7. Abrir en el navegador
# http://localhost:5000
```

### Despliegue con Docker

Para producción o pruebas locales en contenedores:

```bash
# Construir y levantar servicios
docker compose up -d --build

# Ver logs
docker compose logs -f

# Detener
docker compose down
```

### Evaluaciones compartidas y seguridad

- Selecciona los formatos en **Configurar prueba**. Los cuatro vienen activados. Para completar, la calificación admite las variantes registradas en el banco e ignora mayúsculas, tildes y espacios repetidos. Para unir, cada término debe corresponder correctamente para obtener el punto.
- Inicia sesión como profesor para guardar y compartir. El enlace y el QR apuntan a una evaluación guardada. Si tienes enlaces antiguos que contienen `?mode=estudiante&quiz=...`, comparte el nuevo enlace desde **Mis pruebas creadas**.
- El servidor valida el conjunto asignado, la cantidad y los tipos de las respuestas. Una segunda entrega modificada con el mismo documento recibe un error. Si se repite exactamente el envío por un fallo de red, se recupera el resultado existente.
- El resultado público incluye el puntaje y cuáles preguntas se acertaron. El profesor conserva el detalle de las soluciones. Los documentos ingresados en el enlace público son declarados por el estudiante y no se verifican contra un registro de identidad.
- El proxy de Gemini y el índice RAG requieren rol profesor o administrador. El índice RAG separa el material por cuenta. La aplicación aplica límites de solicitudes al acceso, la carga de archivos, el uso del proxy y la entrega de intentos. Los límites se mantienen en memoria en el proceso de la aplicación.
- El ZIP se entrega sin bases de datos, índice de documentos ni credenciales. Para conservar datos existentes, respalda tu base y configura `DATABASE_URL` para apuntar a ella o copia tu `bioaula.db` a la ubicación correspondiente. Al iniciar se crea la tabla de control de nuevos envíos, y los bancos de selección múltiple existentes siguen disponibles.

### Configuración del proveedor de IA

En **Ajustes**, selecciona Gemini, OpenAI, Anthropic Claude, Groq u OpenRouter. Ingresa una clave emitida por el servicio seleccionado y confirma el identificador del modelo. Puedes editar el modelo según los permisos de tu cuenta.

**Otro compatible con OpenAI** acepta una URL base HTTPS, por ejemplo `https://api.ejemplo.com/v1`, y añade `/chat/completions` cuando corresponde. El servicio debe aceptar autenticación Bearer, Chat Completions y conexiones CORS desde el navegador. BioAula envía las solicitudes de esta opción directamente al destino indicado. Con los proveedores predefinidos, el servidor reenvía la solicitud al endpoint oficial. La clave personal permanece en la sesión de la pestaña y se elimina con **Quitar clave personal** o al cerrar sesión.

Los modelos con visión pueden procesar imágenes. Si un PDF carece de texto extraíble, usa Gemini o Claude con un modelo que admita PDF, o conviértelo a texto antes de cargarlo.

El administrador puede mantener `GEMINI_API_KEY` en `.env` como opción institucional para docentes que no hayan configurado una clave personal. Si activas esa clave, define `TEACHER_INVITE_CODE` para permitir autorregistro docente con invitación. Sin código, un administrador debe crear esas cuentas. En instalaciones sin clave de servidor, el registro docente sigue abierto salvo que configures una invitación.

En una instalación persistente configura valores aleatorios y distintos para `SECRET_KEY` y `JWT_SECRET_KEY`. Puedes generar cada uno con `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Si una clave fue incluida en un ZIP anterior, revócala y genera una nueva.

### Configuración de RAG (opcional)

Por defecto, BioAula usa **Sentence Transformers** (`all-MiniLM-L6-v2`) para embeddings con persistencia en **ChromaDB** mediante `upsert` idempotente. Para usar **Ollama**:

```bash
# Instalar Ollama
# https://ollama.com/download

# Descargar modelo de embeddings
ollama pull nomic-embed-text
```

Si Ollama no está disponible, BioAula usa automáticamente Sentence Transformers o el fallback nativo. Si RAG no está activo, la generación usa el material de entrada dentro de los límites de la solicitud.

---

## Tecnologías

### Backend
| Tecnología | Versión | Uso |
|-----------|---------|-----|
| Python | 3.10+ | Lenguaje principal |
| Flask | 3.1+ | Framework web |
| SQLAlchemy | 3.1+ | ORM y base de datos |
| Flask-JWT-Extended | 4.6+ | Autenticación JWT |
| Flask-Bcrypt | 1.0+ | Hash de contraseñas |
| ReportLab | 4.0+ | Generación de PDF |
| ChromaDB | 1.5+ | Base de datos vectorial |
| Sentence Transformers | 3.0+ | Embeddings (fallback) |
| Ollama | — | Embeddings (preferente) |

### Frontend
| Tecnología | Uso |
|-----------|-----|
| JavaScript (ES6 Modules) | Lógica de aplicación |
| CSS3 (Custom Properties) | Estilos con tema oscuro |
| Gemini 2.5 Flash API | Generación de contenido IA |
| QRCode.js | Generación de códigos QR |

### Base de Datos
| Tecnología | Uso |
|-----------|-----|
| SQLite | Desarrollo (por defecto) |
| PostgreSQL | Producción (configurable vía DATABASE_URL) |
| ChromaDB | Almacenamiento vectorial RAG |

---

## Roadmap

- [ ] **Chat con documentos** — conversación interactiva con el material de estudio usando RAG
- [ ] **Recomendaciones pedagógicas IA** — sugerencias automáticas basadas en patrones de error históricos
- [ ] **Exportación Excel** — descarga de estadísticas y resultados en formato XLSX
- [ ] **Dashboard avanzado** — gráficos interactivos, filtros por fecha, tendencias
- [ ] **Banco de conocimiento por materia** — reutilización de materiales indexados entre pruebas
- [ ] **Usuarios activos** — métricas de actividad por período
- [ ] **Top profesores** — ranking de actividad docente
- [ ] **Crecimiento mensual** — visualización de adopción y uso

---

