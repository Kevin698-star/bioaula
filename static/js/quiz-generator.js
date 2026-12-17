import { escapeHtml as esc } from './html.js';
import { normalizeGeneratedQuestion, questionLabels, questionType } from './question-types.js';
/**
 * BioAula · quiz-generator.js
 * Generación del banco de preguntas e interacción con el backend Flask.
 */

import { state, generateAI, saveQuiz } from './state.js';
import { toast, setGenerating, refreshStatsBadge } from './ui.js';
import { buildGeminiFileParts } from './files.js';
import { showStudyMaterial } from './quiz-player.js';
import { getToken } from './auth.js';

// ── Generar banco de preguntas + material de apoyo ────────────────────────────

export async function generateAll() {
  const topic      = document.getElementById('topic').value.trim();
  const matText    = document.getElementById('material-text').value.trim();
  const nivel      = document.getElementById('nivel').value;
  const numQ       = parseInt(document.getElementById('num-questions').value);
  const bankSize   = parseInt(document.getElementById('bank-size').value);
  const urls       = document.getElementById('urls').value.trim();
  const types = [...document.querySelectorAll('[name="question-type"]:checked')].map(input => input.value);
  if (!Number.isInteger(numQ) || !Number.isInteger(bankSize) || numQ < 1 || numQ > bankSize) {
    toast('La cantidad por estudiante debe estar dentro del tamaño del banco.', true);
    return;
  }
  if (!types.length) { toast('Selecciona al menos un formato de pregunta', true); return; }
  const counts = Object.fromEntries(types.map((kind, index) =>
    [kind, Math.floor(bankSize / types.length) + Number(index < bankSize % types.length)]));
  const token = getToken();

  if (!topic) { toast('Escribe el nombre del tema', true); return; }
  if (!matText && !urls && state.uploadedFiles.length === 0) {
    toast('Agrega material de estudio', true); return;
  }

  setGenerating(true);
  document.getElementById('prof-output').innerHTML = `
    <div class="loading-box">
      <div class="dots"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>
      Indexando material con RAG y generando banco de ${bankSize} preguntas...
    </div>`;

  const extraParts = buildGeminiFileParts();

  // ── RAG: indexar material + recuperar contexto relevante ──────────────
  let ragContext = null;
  const docId = 'gen_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
  const fullText = buildFullMaterialText(matText, state.uploadedFiles);

  if (token && fullText.trim().length > 100) {
    try {
      const indexRes = await fetch('/api/rag/index-document', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ document_id: docId, text: fullText }),
      });
      if (indexRes.ok) {
        const searchRes = await fetch('/api/rag/search', {
          method: 'POST',
          signal: AbortSignal.timeout(10000),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ document_id: docId, query: topic }),
        });
        if (searchRes.ok) {
          const { context } = await searchRes.json();
          if (context && context.length > 0) {
            ragContext = context;
          }
        }
      }
    } catch (_) {
      // Fallback silencioso al material completo
    }
  }

  // Usar contexto RAG si está disponible, si no el texto completo
  const effectiveMaterial = (ragContext || fullText).slice(0, 100000);
  if (ragContext) {
    console.log(`RAG: ${fullText.length} → ${ragContext.length} caracteres (${Math.round((1 - ragContext.length / fullText.length) * 100)}% menos)`);
  }

  const requestPrompts = async (size, distribution) => {
    const res = await fetch('/api/build-prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic, nivel, numQ: Math.min(numQ, size), bankSize: size,
        counts: distribution, materialText: effectiveMaterial, urls,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al preparar la generación');
    return data;
  };

  const validate = async quiz => {
    const response = await fetch('/api/check-quiz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(quiz),
    });
    if (!response.ok) throw new Error((await response.json()).error || 'Banco inválido');
  };

  try {
    const banco = [];
    const used = new Set();
    let guide;
    for (const [kind, count] of Object.entries(counts)) {
      let remaining = count;
      while (remaining > 0) {
        const size = Math.ceil(remaining / Math.ceil(remaining / 8));
        const prompts = await requestPrompts(size, { [kind]: size });
        guide ??= prompts;
        const avoid = banco.map(q => q.pregunta.slice(0, 120)).join('\n');
        const prompt = avoid
          ? `${prompts.quizPrompt}

Evita repetir estos enunciados del banco:
${avoid}`
          : prompts.quizPrompt;
        let accepted = false;
        let issue = '';
        for (let attempt = 0; attempt < 2 && !accepted; attempt++) {
          document.querySelector('#prof-output .loading-box').textContent =
            `${banco.length} de ${bankSize} preguntas · ${questionLabels[kind]}${attempt ? ' · Corrigiendo lote…' : ''}`;
          const instruction = attempt
            ? `${prompt}

En el lote anterior hubo este problema: ${issue}. Devuelve el lote completo corregido.`
            : prompt;
          const raw = await generateAI(instruction, prompts.quizSystem, extraParts, true);
          const questions = parseQuizJSON(raw)?.preguntas;
          if (!Array.isArray(questions) || questions.length !== size ||
              questions.some(q => !q || q.tipo !== kind || typeof q.pregunta !== 'string')) {
            issue = `se requieren exactamente ${size} preguntas de tipo ${kind} en JSON válido`;
            continue;
          }
          const batch = questions.map(normalizeGeneratedQuestion);
          const keys = batch.map(q => q.pregunta.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es'));
          if (keys.some(key => used.has(key)) || new Set(keys).size !== keys.length) {
            issue = 'había enunciados repetidos';
            continue;
          }
          try {
            await validate({ topic, nivel, numQ: size, banco: batch });
          } catch (error) {
            issue = error.message;
            continue;
          }
          banco.push(...batch);
          keys.forEach(key => used.add(key));
          remaining -= size;
          accepted = true;
        }
        if (!accepted) {
          throw new Error(`El modelo no completó el lote de ${questionLabels[kind]} (${banco.length}/${bankSize} preguntas válidas): ${issue}.`);
        }
      }
    }
    document.querySelector('#prof-output .loading-box').textContent = 'Generando material de apoyo…';
    const apoyo = await generateAI(guide.apoyoPrompt, guide.apoyoSystem, extraParts);
    // Intercalar formatos para que el banco no quede agrupado por tipo.
    const byType = types.map(kind => banco.filter(q => q.tipo === kind));
    const mixed = byType[0].flatMap((_, index) => byType.flatMap(group => group.slice(index, index + 1)));
    const quiz = { topic, nivel, numQ, bankSize, banco: mixed, apoyo };
    await validate(quiz);
    await saveQuizToBackend(quiz);
    saveQuiz(quiz);
    if (quiz._id) loadTeacherQuizzes();

    showProfOutput();
    renderShareLink();
    showQuizReadyBadge();
    showStudyMaterial();
    toast(`¡Banco de ${banco.length} preguntas generado!`);
  } catch (e) {
    renderGenerationError(e);
    toast('Error: ' + e.message, true);
  }

  setGenerating(false);
}

// ── Parser robusto de JSON ────────────────────────────────────────────────────

export function parseQuizJSON(raw) {
  if (!raw) return null;

  // Estrategia 1: parseo directo
  try { return JSON.parse(raw.trim()); } catch (_) {}

  // Estrategia 2: limpiar backticks
  let clean = raw.replace(/^```+(?:json)?\s*/i, '').replace(/\s*```+$/i, '').trim();
  try { return JSON.parse(clean); } catch (_) {}

  // Estrategia 3: extraer objeto más grande
  const objMatch = clean.match(/\{[\s\S]*\}/);
  if (objMatch) { try { return JSON.parse(objMatch[0]); } catch (_) {} }

  // Estrategia 4: buscar array de preguntas directamente
  const arrMatch = clean.match(/"preguntas"\s*:\s*(\[[\s\S]*\])/);
  if (arrMatch) { try { return { preguntas: JSON.parse(arrMatch[1]) }; } catch (_) {} }

  // Estrategia 5: reparar JSON truncado
  const objStart = clean.indexOf('{');
  if (objStart !== -1) {
    let depth = 0, lastGoodEnd = -1;
    for (let i = objStart; i < clean.length; i++) {
      if (clean[i] === '{') depth++;
      else if (clean[i] === '}') { depth--; if (depth === 0) { lastGoodEnd = i; break; } }
    }
    if (lastGoodEnd !== -1) {
      try { return JSON.parse(clean.slice(objStart, lastGoodEnd + 1)); } catch (_) {}
    }
    const partial = clean.slice(objStart);
    for (const fix of [partial + ']}', partial + '"]}', partial + '"]}']) {
      try { const r = JSON.parse(fix); if (r.preguntas) return r; } catch (_) {}
    }
  }

  // Estrategia 6: extraer preguntas individuales
  const items = [];
  const re = /\{[^{}]*\}/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    try {
      const question = JSON.parse(m[0]);
      if (typeof question.pregunta === 'string' && Object.hasOwn(question, 'correcta')) items.push(question);
    } catch (_) {}
  }
  if (items.length > 0) return { preguntas: items };

  return null;
}

// ── Render del output del profesor ───────────────────────────────────────────

export function showProfOutput() {
  const q = state.quiz;
  const subtemas = [...new Set(q.banco.map(p => p.subtema).filter(Boolean))];

  document.getElementById('prof-output').innerHTML = `
    <div class="card quiz-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1rem;flex-wrap:wrap;gap:8px">
        <div>
          <p style="font-family:'Syne',sans-serif;font-weight:700;font-size:15px;color:var(--accent)">${esc(q.topic)}</p>
          <p style="font-size:12px;color:var(--text3);margin-top:2px">Banco de ${q.banco.length} preguntas · ${q.numQ} por estudiante</p>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text3);margin-bottom:8px;text-transform:uppercase;letter-spacing:0.5px;font-weight:500">Subtemas cubiertos</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:1rem">
        ${subtemas.map(s => `<span class="chip">${esc(s)}</span>`).join('')}
      </div>
      <div class="divider"></div>
      <p style="font-size:12px;color:var(--text3);margin-bottom:10px;text-transform:uppercase;letter-spacing:0.5px;font-weight:500">Vista previa del banco</p>
      <div style="max-height:200px;overflow-y:auto">
        ${q.banco.slice(0, 8).map((p, i) => `
          <div style="font-size:13px;color:var(--text2);padding:5px 0;border-bottom:1px solid var(--border)">
            <span style="color:var(--text3);margin-right:8px">${i + 1}.</span><span class="chip">${questionLabels[questionType(p)]}</span> ${esc(p.pregunta)}
          </div>`).join('')}
        ${q.banco.length > 8 ? `<div style="font-size:12px;color:var(--text3);padding:6px 0">... y ${q.banco.length - 8} preguntas más en el banco</div>` : ''}
      </div>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" onclick="window.BioAula.switchView('estudiante')">Probar como estudiante →</button>
        <button class="btn btn-sm" onclick="window.BioAula.regenerateQuiz()">Regenerar banco</button>
      </div>
    </div>

    <div class="card" style="border-color:rgba(96,165,250,0.35);background:rgba(96,165,250,0.04);margin-top:0">
      <div class="card-header" style="margin-bottom:0.75rem">
        <div class="card-icon" style="background:rgba(96,165,250,0.1)">🔗</div>
        <div>
          <div class="card-title" style="color:var(--blue)">Acceso para estudiantes</div>
          <div class="card-sub">Comparte el enlace con tu clase</div>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text3);margin-bottom:10px">
        ${q._id ? 'El servidor asigna y califica las preguntas.' : 'Inicia sesión como profesor y genera una evaluación para obtener un enlace.'}
      </p>
      <div ${q._id ? '' : 'hidden'} class="share-actions">
        <div id="share-link-box" style="flex:1;min-width:200px;padding:8px 12px;background:var(--bg);border:1px solid var(--border2);border-radius:var(--radius-sm);font-size:12px;color:var(--accent2);word-break:break-all;font-family:monospace;max-height:56px;overflow:hidden">Generando enlace...</div>
        <button class="btn btn-sm" style="border-color:rgba(96,165,250,0.4);color:var(--blue);flex-shrink:0" onclick="window.BioAula.copyShareLink()">📋 Copiar</button>
      </div>
      <div ${q._id ? '' : 'hidden'} class="share-actions share-secondary">
        <button class="btn btn-sm" onclick="window.BioAula.openStudentMode()" style="border-color:rgba(96,165,250,0.4);color:var(--blue)">🎓 Abrir vista estudiante</button>
        <button class="btn btn-sm" onclick="window.BioAula.showQR()" style="border-color:rgba(96,165,250,0.4);color:var(--blue)">📱 Ver código QR</button>
      </div>
      <div id="qr-container" style="display:none;margin-top:12px;text-align:center">
        <img id="quiz-qr" width="180" height="180" alt="Código QR del enlace de evaluación">
        <p style="font-size:11px;color:var(--text3);margin-top:6px">Escanea con la cámara del celular</p>
      </div>
    </div>`;
}

function renderGenerationError(e) {
  const msg      = e.message || '';
  const isQuota  = /quota|RESOURCE_EXHAUSTED|rate|429|free_tier/.test(msg);
  const isApiKey = /API_KEY|api key|401|403/.test(msg);
  const waitMatch = msg.match(/retry in ([\d.]+)s/i);
  const waitSecs  = waitMatch ? Math.ceil(parseFloat(waitMatch[1])) : null;

  let title, body, extra = '';

  if (isQuota) {
    title = '⏳ Límite de uso del proveedor';
    body  = 'El proveedor rechazó la solicitud por un límite de uso o de frecuencia.';
    extra = `
      <div style="margin:10px 0;padding:10px 14px;background:rgba(251,191,36,0.07);border:1px solid rgba(251,191,36,0.3);border-radius:var(--radius-sm);font-size:12px;color:#fde68a;line-height:1.6">
        <strong>¿Qué puedo hacer?</strong><br>
        • Espera ${waitSecs ? `<strong>~${waitSecs} segundos</strong> y vuelve a intentar` : 'unos minutos'}<br>
        • Revisa el cupo disponible en tu proveedor
      </div>
      ${waitSecs ? `<div id="quota-countdown" style="font-size:12px;color:var(--text3);margin-bottom:10px">Puedes reintentar en <strong id="countdown-num">${waitSecs}</strong>s...</div>` : ''}`;
  } else if (isApiKey) {
    title = '🔑 API Key inválida o sin permisos';
    body  = 'Verifica el proveedor, el modelo y la clave en Ajustes.';
  } else {
    title = '⚠ Error al generar';
    body  = msg || 'Error desconocido. Verifica tu conexión y API Key.';
    extra = `<p style="font-size:12px;color:var(--text3);margin-bottom:10px">Comprueba el mensaje del lote y vuelve a intentar. Si el modelo falla repetidamente, prueba con otro modelo en Ajustes.</p>`;
  }

  document.getElementById('prof-output').innerHTML = `
    <div class="card" style="border-color:rgba(248,113,113,0.3)">
      <p style="color:var(--danger);font-size:14px;font-weight:500;margin-bottom:6px">${title}</p>
      <p style="font-size:13px;color:var(--text2);margin-bottom:8px">${esc(body)}</p>
      ${extra}
      <button class="btn btn-primary btn-sm" id="retry-btn" onclick="window.BioAula.generateAll()">Reintentar →</button>
    </div>`;

  if (isQuota && waitSecs) {
    let remaining = waitSecs;
    const tick = setInterval(() => {
      remaining--;
      const cdEl  = document.getElementById('countdown-num');
      if (cdEl) cdEl.textContent = remaining;
      if (remaining <= 0) {
        clearInterval(tick);
        const cdBox = document.getElementById('quota-countdown');
        if (cdBox) cdBox.textContent = '¡Listo! Puedes reintentar ahora.';
        const btn = document.getElementById('retry-btn');
        if (btn) { btn.textContent = 'Reintentar ahora →'; btn.style.animation = 'pulse 1s infinite'; }
      }
    }, 1000);
  }
}

// ── Badge y estado del quiz ───────────────────────────────────────────────────

export function showQuizReadyBadge() {
  const b = document.getElementById('quiz-badge');
  if (b && state.quiz) b.style.display = 'inline';
}

export function regenerateQuiz() {
  if (!confirm('¿Regenerar el banco? Se perderá la prueba actual.')) return;
  state.quiz = null;
  sessionStorage.removeItem('bioaula_quiz');
  document.getElementById('prof-output').innerHTML = '';
  document.getElementById('quiz-badge').style.display = 'none';
  toast('Banco eliminado. Genera uno nuevo.');
}

// ── Share link ────────────────────────────────────────────────────────────────

export function buildShareLink() {
  return state.quiz?._id ? `${window.location.origin}/quiz/${state.quiz._id}` : '';
}

export function renderShareLink() {
  const el = document.getElementById('share-link-box');
  if (el) el.textContent = buildShareLink();
}

export function copyShareLink() {
  const link = buildShareLink();
  if (!link) return;
  navigator.clipboard.writeText(link)
    .then(() => toast('¡Enlace copiado!'))
    .catch(() => {
      const ta = document.createElement('textarea');
      ta.value = link;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      toast('¡Enlace copiado!');
    });
}

export function openStudentMode() {
  const link = buildShareLink();
  if (link) window.open(link, '_blank', 'noopener');
}

export function showQR() {
  const container = document.getElementById('qr-container');
  const image = document.getElementById('quiz-qr');
  const quizId = state.quiz?._id;
  if (!container || !image || !quizId) return;
  const visible = container.style.display !== 'none';
  if (!visible && !image.hasAttribute('src')) {
    image.src = `/api/public/quizzes/${quizId}/qr.png`;
  }
  container.style.display = visible ? 'none' : 'block';
}

// ── Persistir prueba en el backend ────────────────────────────────────────────

// ── RAG: construir texto completo del material ────────────────────────────────

function buildFullMaterialText(matText, uploadedFiles) {
  const parts = [];
  if (matText) parts.push(matText);
  for (const f of uploadedFiles) {
    if (f.type === 'text' && f.content) {
      parts.push('[Archivo: ' + f.name + ']\n' + f.content);
    }
  }
  return parts.join('\n\n');
}

async function saveQuizToBackend(quiz) {
  const token = getToken();
  if (!token) return;

  const res = await fetch('/api/quizzes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(quiz),
  });
  const data = await res.json();
  if (!res.ok || !data.quiz) throw new Error(data.error || 'No se pudo guardar la evaluación');
  quiz._id = data.quiz.id;
  quiz.banco = data.quiz.banco;
}

// ── Gestión de Evaluaciones Previas del Profesor ─────────────────────────────

export async function loadTeacherQuizzes() {
  const container = document.getElementById('my-quizzes-list');
  if (!container) return;

  const token = getToken();
  if (!token) {
    container.innerHTML = '<p style="color:var(--text3);font-size:13px;padding:8px 0">Inicia sesión como profesor para ver tus evaluaciones guardadas en la nube.</p>';
    return;
  }

  container.innerHTML = '<p style="color:var(--text3);font-size:13px;padding:8px 0">Cargando evaluaciones...</p>';

  try {
    const res = await fetch('/api/quizzes', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Error al obtener pruebas');
    const data = await res.json();
    const quizzes = data.quizzes || [];

    if (quizzes.length === 0) {
      container.innerHTML = '<p style="color:var(--text3);font-size:13px;padding:8px 0">No tienes evaluaciones guardadas aún. Crea tu primera prueba arriba.</p>';
      return;
    }

    container.innerHTML = quizzes.map(q => {
      const isCurrent = state.quiz?._id === q.id;
      const fecha = q.fecha_creacion
        ? new Date(q.fecha_creacion).toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: 'numeric' })
        : '';
      return `
        <div class="quiz-list-item${isCurrent ? ' is-current' : ''}">
          <div>
            <div style="font-weight:600;font-size:14px;color:var(--text)">${esc(q.titulo)} ${isCurrent ? '<span style="font-size:10px;padding:2px 8px;border-radius:12px;background:var(--accent);color:var(--bg);margin-left:6px">Activa</span>' : ''}</div>
            <div style="font-size:12px;color:var(--text3);margin-top:2px">Nivel: ${esc(q.nivel || 'N/A')} · ${q.bank_size || q.num_q || 0} preguntas · ${fecha}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button class="btn btn-sm" onclick="window.BioAula.selectTeacherQuiz(${q.id})" ${isCurrent ? 'disabled' : ''}>
              ${isCurrent ? 'Cargada' : 'Seleccionar'}
            </button>
            <button class="btn btn-sm" onclick="navigator.clipboard.writeText('${window.location.origin}/quiz/${q.id}').then(() => window.BioAula.toast('¡Enlace copiado!'))">
              🔗
            </button>
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    container.innerHTML = `<p style="color:var(--danger);font-size:13px;padding:8px 0">Error al cargar evaluaciones: ${esc(err.message)}</p>`;
  }
}

export async function selectTeacherQuiz(quizId) {
  const token = getToken();
  if (!token) return;

  try {
    const res = await fetch(`/api/quizzes/${quizId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('No se pudo cargar la prueba');
    const data = await res.json();
    const q = data.quiz;

    state.quiz = {
      topic: q.titulo,
      nivel: q.nivel,
      numQ: q.num_q,
      bankSize: q.bank_size,
      banco: q.banco,
      apoyo: q.apoyo || '',
      _id: q.id,
    };

    saveQuiz(state.quiz);
    showProfOutput();
    renderShareLink();
    showQuizReadyBadge();
    showStudyMaterial();
    loadTeacherQuizzes();
    toast(`Evaluación "${q.titulo}" activada`);
  } catch (err) {
    toast(err.message, true);
  }
}
