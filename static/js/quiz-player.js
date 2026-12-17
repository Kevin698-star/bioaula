/**
 * BioAula · quiz-player.js
 * Lógica del flujo de prueba para el estudiante: inicio, preguntas protegidas contra trampas y resultados.
 */

import { state, generateAI, saveResults } from './state.js';
import { toast, refreshStatsBadge } from './ui.js';
import { escapeHtml as esc } from './html.js';
import { questionLabels, questionType, isCorrect, formatAnswer } from './question-types.js';

const LETTERS = 'ABCDEFGH';
let starting = false;
let quizTimerInterval = null;
let quizSecondsElapsed = 0;

// ── Material de estudio ───────────────────────────────────────────────────────

export function showStudyMaterial() {
  const el = document.getElementById('study-material-preview');
  if (!el || !state.quiz) return;
  el.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-icon">📖</div>
        <div>
          <div class="card-title">Material de estudio · ${esc(state.quiz.topic)}</div>
          <div class="card-sub">Repasa antes de comenzar</div>
        </div>
      </div>
      <div class="support-block">${esc(state.quiz.apoyo || 'Sin material de apoyo todavía.')}</div>
    </div>`;
}

// ── Inicio del quiz ───────────────────────────────────────────────────────────

export async function startQuiz() {
  if (starting) return;
  if (!state.quiz) { toast('El profesor aún no ha generado una prueba', true); return; }

  const name = document.getElementById('student-name').value.trim();
  const doc  = document.getElementById('student-doc').value.trim();

  if (!name)                   { toast('Escribe tu nombre completo', true); return; }
  if (!doc)                    { toast('Escribe tu número de documento', true); return; }
  if (!/^\d{5,15}$/.test(doc)) { toast('El documento debe tener entre 5 y 15 dígitos', true); return; }

  const ya = !state.studentMode && state.results.find(r => r.doc === doc);
  if (ya && !confirm(`El documento ${doc} ya completó esta prueba con ${ya.pct}%. ¿Deseas repetirla?`)) return;

  state.studentName    = name;
  state.studentDoc     = doc;
  state.currentQ       = 0;
  state.studentAnswers = [];
  if (state.studentMode) {
    starting = true;
    const button = document.getElementById('start-quiz-btn');
    if (button) button.disabled = true;
    try {
      const response = await fetch(`/api/quizzes/${state.quiz._id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: name, documento: doc }),
      });
      const data = await response.json();
      if (!response.ok || !data.preguntas?.length) throw new Error(data.error || 'No se pudo iniciar');
      state.myQuestions = data.preguntas;
    } catch (error) {
      toast(error.message, true);
      return;
    } finally {
      if (button) button.disabled = false;
      starting = false;
    }
  } else {
    state.myQuestions = selectQuestions(name);
  }

  // Iniciar temporizador
  startTimer();

  document.getElementById('student-start').style.display   = 'none';
  document.getElementById('quiz-container').style.display  = 'block';
  renderQuestion();
}

function startTimer() {
  clearInterval(quizTimerInterval);
  quizSecondsElapsed = 0;
  updateTimerDisplay();
  quizTimerInterval = setInterval(() => {
    quizSecondsElapsed++;
    updateTimerDisplay();
  }, 1000);
}

function stopTimer() {
  clearInterval(quizTimerInterval);
}

function formatTime(secs) {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function updateTimerDisplay() {
  const timerEl = document.getElementById('quiz-timer');
  if (timerEl) {
    timerEl.textContent = `⏱ ${formatTime(quizSecondsElapsed)}`;
  }
}

// ── Selección determinística de preguntas ─────────────────────────────────────

function selectQuestions(name) {
  const seed  = [...name].reduce((a, c, i) => a + c.charCodeAt(0) * (i + 1), 0);
  const banco = [...state.quiz.banco];

  // Shuffle determinístico
  for (let i = banco.length - 1; i > 0; i--) {
    const j = Math.abs(Math.floor(Math.sin(seed * (i + 1)) * 10000)) % (i + 1);
    [banco[i], banco[j]] = [banco[j], banco[i]];
  }

  const subtemas = [...new Set(state.quiz.banco.map(p => p.subtema).filter(Boolean))];
  const numQ     = state.quiz.numQ || 10;
  const selected = [];

  // Priorizar la variedad de formatos, luego cubrir subtemas.
  for (const kind of new Set(banco.map(questionType))) {
    if (selected.length >= numQ) break;
    selected.push(banco.find(question => questionType(question) === kind));
  }

  // Al menos 1 pregunta por subtema
  for (const sub of subtemas) {
    if (selected.length >= numQ) break;
    if (selected.some(question => question.subtema === sub)) continue;
    const q = banco.find(p => p.subtema === sub);
    if (q) selected.push(q);
  }

  // Completar con el resto del banco
  for (const q of banco) {
    if (selected.length >= numQ) break;
    if (!selected.includes(q)) selected.push(q);
  }

  return selected.slice(0, numQ);
}

// ── Render de una pregunta (Anti-trampas: NO inyecta la respuesta en el DOM) ──

export function renderQuestion() {
  const total = state.myQuestions.length;
  const curr  = state.currentQ;
  const q     = state.myQuestions[curr];

  document.getElementById('progress-bar').style.width = `${(curr / total) * 100}%`;

  const kind = questionType(q);
  let controls;
  if (kind === 'completar') {
    controls = `<label class="answer-field" for="fill-answer">Escribe la palabra o frase que falta</label>
      <input id="fill-answer" type="text" maxlength="160" autocomplete="off" required>`;
  } else if (kind === 'unir') {
    controls = `<p class="answer-instruction">Elige una opción distinta para cada concepto.</p>
      <div class="match-list">${q.terminos.map(term => `
        <label class="match-row">
          <span>${esc(term)}</span>
          <select required aria-label="Relacionar ${esc(term)}">
            <option value="">Selecciona una opción</option>
            ${q.opciones.map((option, i) => `<option value="${i}">${esc(option)}</option>`).join('')}
          </select>
        </label>`).join('')}</div>`;
  } else {
    controls = `<div class="options">${q.opciones.map((option, index) => `
      <label class="option-btn">
        <input type="radio" name="answer" value="${index}" required>
        <span class="option-letter" aria-hidden="true">${LETTERS[index]}</span>
        <span>${esc(option)}</span>
      </label>`).join('')}</div>`;
  }

  const area = document.getElementById('question-area');
  area.innerHTML = `
    <div class="card quiz-card">
      <div class="quiz-meta">
        <div class="question-num">Pregunta ${curr + 1} de ${total} · ${questionLabels[kind]}</div>
        <div id="quiz-timer" class="quiz-timer">⏱ ${formatTime(quizSecondsElapsed)}</div>
      </div>
      <h2 class="question-text" tabindex="-1">${esc(q.pregunta)}</h2>
      <form id="answer-form">
        ${controls}
        <div class="quiz-next">
          <button class="btn btn-primary" type="submit">
            ${curr + 1 < total ? 'Siguiente pregunta →' : 'Enviar evaluación →'}
          </button>
        </div>
      </form>
    </div>`;
  area.querySelector('h2').focus();
  area.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    let selected;
    if (kind === 'completar') {
      selected = area.querySelector('#fill-answer').value.trim();
      if (!selected) { toast('Escribe una respuesta', true); return; }
    } else if (kind === 'unir') {
      selected = [...area.querySelectorAll('select')].map(select => Number(select.value));
      if (new Set(selected).size !== selected.length) {
        toast('Elige una opción distinta para cada concepto', true);
        return;
      }
    } else {
      selected = Number(new FormData(event.currentTarget).get('answer'));
    }
    state.studentAnswers.push({ question_id: q.id, selected });
    nextQuestion();
  });
}

// ── Siguiente pregunta ────────────────────────────────────────────────────────

function nextQuestion() {
  state.currentQ++;
  if (state.currentQ >= state.myQuestions.length) {
    stopTimer();
    showResults();
  } else {
    renderQuestion();
  }
}

// ── Enviar intento y Renderizar Resultados ────────────────────────────────────

export async function showResults() {
  document.getElementById('quiz-container').style.display = 'none';
  const rc = document.getElementById('results-container');
  rc.style.display = 'block';

  rc.innerHTML = `
    <div class="loading-box">
      <div class="dots"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>
      Calificando de forma segura y procesando resultados...
    </div>`;

  // Calificar en el backend si hay ID de quiz, o fallback determinístico local
  let evaluatedAnswers = [];
  let score = 0;
  let total = state.myQuestions.length;
  let pct = 0;

  if (state.studentMode) {
    try {
      const result = await submitAttemptToBackend();
      evaluatedAnswers = result.evaluated;
      score = result.attempt.puntaje;
      total = result.attempt.total;
      pct = result.attempt.porcentaje;
    } catch (error) {
      rc.innerHTML = `<div class="card alert alert-warn">
        <p>${esc(error.message)}</p>
        <button class="btn btn-primary" id="retry-submit">Reintentar envío</button>
      </div>`;
      rc.querySelector('#retry-submit').addEventListener('click', showResults);
      return;
    }
  } else {
    evaluatedAnswers = state.studentAnswers.map(({ selected }, index) => {
      const question = state.myQuestions[index];
      return { ...question, selected, correct: question.correcta, is_correct: isCorrect(question, selected) };
    });
    score = evaluatedAnswers.filter(a => a.is_correct).length;
    pct = Math.round((score / total) * 100);
  }

  const circ = 2 * Math.PI * 40;
  const offset = circ - (pct / 100) * circ;

  const msg = pct >= 85 ? '¡Excelente! Dominas el tema.'
    : pct >= 70 ? 'Muy bien. Repasa los errores.'
    : pct >= 60 ? 'Aprobado. Refuerza los conceptos fallidos.'
    : 'Necesitas repasar el tema completo.';

  // Calcular subtemas
  const subtemasMap = Object.create(null);
  evaluatedAnswers.forEach(a => {
    const sub = a.subtema || 'General';
    if (!subtemasMap[sub]) subtemasMap[sub] = { ok: 0, total: 0 };
    subtemasMap[sub].total++;
    if (a.is_correct) subtemasMap[sub].ok++;
  });

  const subtemasDebiles = Object.entries(subtemasMap)
    .filter(([, v]) => v.ok / v.total < 0.6)
    .map(([k]) => k);

  // Guardar resultado local para estadísticas inmediatas
  const result = {
    name: state.studentName,
    doc: state.studentDoc,
    score,
    total,
    pct,
    subtemas: subtemasMap,
    subtemasDebiles,
    timeTaken: quizSecondsElapsed,
    timestamp: Date.now(),
  };

  if (!state.studentMode) {
    state.results = state.results.filter(r => r.doc !== state.studentDoc);
    state.results.push(result);
    saveResults();
    refreshStatsBadge();
  }

  rc.innerHTML = `
    <div class="card">
      <div style="text-align:center;padding:1rem 0 1.5rem">
        <div class="score-ring">
          <svg width="100" height="100" viewBox="0 0 100 100">
            <circle class="bg" cx="50" cy="50" r="40" stroke-dasharray="${circ}" stroke-dashoffset="0"/>
            <circle class="fg" cx="50" cy="50" r="40" stroke-dasharray="${circ}" stroke-dashoffset="${offset}"/>
          </svg>
          <div>
            <div class="score-num">${pct}%</div>
            <div class="score-label">${score}/${total}</div>
          </div>
        </div>
        <p style="font-family:'Syne',sans-serif;font-size:16px;font-weight:600;color:var(--text);margin-top:8px">${esc(state.studentName)}</p>
        <p style="font-size:12px;color:var(--text3);margin-top:2px">Doc: ${esc(state.studentDoc)} · Tiempo: ${formatTime(quizSecondsElapsed)}</p>
        <p style="font-size:13px;color:var(--text3);margin-top:4px">${msg}</p>
      </div>

      ${subtemasDebiles.length > 0
        ? `<div class="alert alert-warn"><strong>Subtemas a reforzar:</strong> ${esc(subtemasDebiles.join(' · '))}</div>`
        : `<div class="alert alert-ok">✓ ¡Excelente! Dominas todos los subtemas evaluados.</div>`}

      <div class="divider"></div>
      <p style="font-size:12px;font-weight:500;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px">Tu desempeño por subtema</p>
      ${Object.entries(subtemasMap)
        .sort((a, b) => (a[1].ok / a[1].total) - (b[1].ok / b[1].total))
        .map(([sub, v]) => {
          const p     = Math.round((v.ok / v.total) * 100);
          const color = p >= 80 ? 'var(--accent)' : p >= 60 ? 'var(--warn)' : 'var(--danger)';
          const cls   = p >= 80 ? 'score-high'   : p >= 60 ? 'score-mid'  : 'score-low';
          return `<div class="topic-row">
            <div class="topic-name">${esc(sub)}</div>
            <div class="topic-bar-wrap"><div class="topic-bar" style="width:${p}%;background:${color}"></div></div>
            <div class="topic-pct ${cls}">${p}%</div>
            ${p < 60 ? '<span style="font-size:11px;padding:2px 7px;border-radius:20px;background:rgba(248,113,113,0.1);color:var(--danger);margin-left:6px">Reforzar</span>' : ''}
          </div>`;
        }).join('')}

      <div class="divider"></div>
      <p style="font-size:12px;font-weight:500;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px">Detalle de respuestas verificadas</p>
      ${evaluatedAnswers.map((a) => {
        const ok = a.is_correct;
        const optSelected = formatAnswer(a, a.selected);
        const optCorrect = formatAnswer(a, a.correct);
        return `<div class="result-item ${ok ? 'result-ok' : 'result-fail'}">
          <span style="margin-right:6px">${ok ? '✓' : '✗'}</span>
          <strong>${esc(a.pregunta)}</strong>
          ${!ok ? `<br><span style="font-size:12px;opacity:0.85;margin-left:16px">Tu respuesta: ${esc(optSelected)}${optCorrect ? ` · Correcta: ${esc(optCorrect)}` : ''}</span>` : ''}
          ${a.explicacion ? `<br><span style="font-size:11px;color:var(--text2);margin-left:16px;display:block;margin-top:4px">💡 ${esc(a.explicacion)}</span>` : ''}
        </div>`;
      }).join('')}
    </div>

    <div id="ai-support-area">
      <div class="loading-box">
        <div class="dots"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>
        Generando retroalimentación personalizada con IA...
      </div>
    </div>
    <div class="btn-row" style="margin-top:1rem">
      <button class="btn" onclick="window.BioAula.retakeQuiz()">Volver al inicio</button>
    </div>`;

  const supportArea = rc.querySelector('#ai-support-area');
  if (state.studentMode || !state.apiKey) {
    supportArea.remove();
    return;
  }

  // Retroalimentación IA personalizada (funciona con API key o con proxy del servidor)
  try {
    const wrongItems = evaluatedAnswers
      .filter(a => !a.is_correct)
      .map(a => ({
        pregunta: a.pregunta,
        subtema: a.subtema,
        opcionElegida: formatAnswer(a, a.selected),
        opcionCorrecta: formatAnswer(a, a.correct),
      }));

    const promptRes = await fetch('/api/student-feedback-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentName: 'Estudiante',
        topic:       state.quiz.topic,
        pct,
        weakTopics: subtemasDebiles,
        wrongItems,
      }),
    });

    const { prompt, system } = await promptRes.json();
    const support = await generateAI(prompt, system);

    if (support) {
      const icon  = pct >= 80 ? '🌟' : '🧬';
      const title = pct >= 80 ? '¡Muy bien hecho!'            : 'Refuerzo personalizado para ti';
      const sub   = pct >= 80 ? 'Sigue así y llega más lejos' : 'Basado en tus errores específicos';

      supportArea.innerHTML = `
        <div class="card quiz-card">
          <div class="card-header">
            <div class="card-icon">${icon}</div>
            <div><div class="card-title">${title}</div><div class="card-sub">${esc(sub)}</div></div>
          </div>
          <div class="support-block">${esc(support)}</div>
        </div>`;
    } else {
      supportArea.innerHTML = '';
    }
  } catch (_) {
    supportArea.innerHTML = '';
  }
}

// ── Enviar intento al backend y recibir evaluación auténtica ──────────────────

async function submitAttemptToBackend() {
  const res = await fetch(`/api/quizzes/${state.quiz._id}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nombre: state.studentName,
      documento: state.studentDoc,
      respuestas: state.studentAnswers,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'No se pudo enviar la evaluación');
  return data;
}

// ── Reintentar prueba ─────────────────────────────────────────────────────────

export function retakeQuiz() {
  stopTimer();
  state.currentQ       = 0;
  state.studentAnswers = [];
  state.studentDoc     = '';

  document.getElementById('results-container').style.display = 'none';
  document.getElementById('student-start').style.display     = 'block';

  const docEl = document.getElementById('student-doc');
  if (docEl) docEl.value = '';
  showStudyMaterial();
}
