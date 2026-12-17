import { providers, requestAI } from './ai.js';

/**
 * BioAula · state.js
 * Estado global de la aplicación y configuración de IA.
 */

// ── Estado global ─────────────────────────────────────────────────────────────
const previousKey = sessionStorage.getItem('bioaula_key') || '';
let ai = { provider: 'gemini', model: providers.gemini.model, key: previousKey, base: '' };
try {
  const saved = JSON.parse(sessionStorage.getItem('bioaula_ai'));
  if (saved && Object.hasOwn(providers, saved.provider)) ai = saved;
} catch (_) {}

export const state = {
  ai,
  get apiKey() { return this.ai.key; },
  quiz:          null,           // { topic, nivel, numQ, bankSize, banco, apoyo }
  results:       [],             // [{ name, doc, score, total, pct, subtemas, ... }]
  uploadedFiles: [],             // [{ name, content, type, mime }]
  currentQ:      0,
  myQuestions:   [],
  studentAnswers:[],
  studentName:   '',
  studentDoc:    '',
  studentMode:   false,
};

export function generateAI(prompt, system = '', parts = [], jsonOutput = false) {
  return requestAI(state.ai, prompt, system, parts, jsonOutput);
}

export function saveAI(settings) {
  state.ai = settings;
  sessionStorage.setItem('bioaula_ai', JSON.stringify(settings));
  sessionStorage.removeItem('bioaula_key');
}

// ── Utilidades de persistencia ─────────────────────────────────────────────────

export function saveQuiz(quiz) {
  state.quiz = quiz;
  sessionStorage.setItem('bioaula_quiz', JSON.stringify(quiz));
}

export function saveResults() {
  localStorage.setItem('bioaula_results', JSON.stringify(state.results));
}

export function loadPersistedData() {
  try {
    const savedQuiz = sessionStorage.getItem('bioaula_quiz');
    if (savedQuiz) state.quiz = JSON.parse(savedQuiz);
  } catch (_) {}

  try {
    const savedResults = localStorage.getItem('bioaula_results');
    if (savedResults) state.results = JSON.parse(savedResults);
  } catch (_) {}
}
