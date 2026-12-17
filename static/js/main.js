/**
 * BioAula · main.js
 * Punto de entrada: inicialización y exposición global de la API pública.
 */

import { providers, customEndpoint } from './ai.js';
import { state, loadPersistedData, saveAI } from './state.js';
import { toast, switchView, switchMatTab, setGenerating, refreshStatsBadge, showApp, toggleStudentDetail } from './ui.js';
import { onDragOver, onDragLeave, onDrop, handleFiles } from './files.js';
import { generateAll, showQuizReadyBadge, regenerateQuiz, renderShareLink, copyShareLink, openStudentMode, showQR, loadTeacherQuizzes, selectTeacherQuiz } from './quiz-generator.js';
import { startQuiz, showStudyMaterial, retakeQuiz } from './quiz-player.js';
import { getToken, getUser, isAuthenticated, logout, fetchMe, login, register, hasRole, saveAuth } from './auth.js';
import { applyPermissions } from './permissions.js';
import { downloadReport } from './stats.js';
import { initAdmin, openCreateUserModal, editUser, deleteUser, saveUser, closeUserModal, onAdminFilter } from './admin.js';

// ── Inicialización ────────────────────────────────────────────────────────────

window.addEventListener('load', async () => {
  localStorage.removeItem('bioaula_token');
  localStorage.removeItem('bioaula_user');
  localStorage.removeItem('bioaula_key');
  loadPersistedData();
  await checkStudentMode();

  // Si tiene API key O si ya está autenticado, mostrar la aplicación principal
  if (!state.studentMode && (state.apiKey || isAuthenticated())) {
    showApp();
  }

  if (state.quiz) {
    showQuizReadyBadge();
    showStudyMaterial();
  }

  refreshStatsBadge();
  if (!state.studentMode) initAdmin();

  document.querySelectorAll('.ai-settings').forEach(form => {
    form.elements.provider.addEventListener('change', () => {
      const provider = form.elements.provider.value;
      form.elements.model.value = providers[provider].model;
      form.elements.key.value = '';
      form.elements.base.value = '';
      form.querySelector('.ai-base').hidden = provider !== 'custom';
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      saveAiForm(form);
    });
  });
  renderAiSettings();

  if (!state.studentMode) initAuthUI();
});

// ── Modo estudiante desde URL ─────────────────────────────────────────────────

async function checkStudentMode() {
  const match = window.location.pathname.match(/^\/quiz\/(\d+)$/);
  if (!match) return;

  state.quiz = null;
  try {
    const res = await fetch(`/api/public/quizzes/${match[1]}`);
    if (!res.ok) throw new Error('No se encontró la evaluación');
    const data = await res.json();
    state.quiz = {
      topic: data.titulo,
      nivel: data.nivel,
      numQ: data.num_q,
      bankSize: data.bank_size,
      banco: data.banco,
      apoyo: data.apoyo || '',
      _id: data.id,
    };
  } catch (_) {
    toast('No se pudo cargar la evaluación compartida', true);
  }

  state.studentMode = true;

  document.getElementById('setup-screen').style.display = 'none';
  document.getElementById('app').style.display          = 'flex';

  ['tab-prof', 'tab-stats', 'tab-admin', 'tab-cfg'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });

  switchView('estudiante');
  showStudyMaterial();
}

// ── Gestión de API Key ────────────────────────────────────────────────────────

function renderAiSettings() {
  const { provider, model, key, base } = state.ai;
  for (const form of document.querySelectorAll('.ai-settings')) {
    form.elements.provider.value = provider;
    form.elements.model.value = model;
    form.elements.key.value = key;
    form.elements.base.value = base;
    form.querySelector('.ai-base').hidden = provider !== 'custom';
  }
  document.querySelectorAll('[data-ai-provider]').forEach(el => {
    el.textContent = key ? providers[provider].label : 'IA generativa';
  });
}

function saveAiForm(form) {
  const fields = form.elements;
  const provider = fields.provider.value;
  const model = fields.model.value.trim();
  const key = fields.key.value.trim();
  const base = fields.base.value.trim();
  if (!Object.hasOwn(providers, provider) || !model || !key || /\s/.test(key)) {
    toast('Ingresa un proveedor, el modelo y una clave API sin espacios.', true);
    return;
  }
  try {
    if (provider === 'custom') customEndpoint(base);
    saveAI({ provider, model, key, base });
    renderAiSettings();
    showApp();
    toast('Configuración de IA guardada para esta pestaña.');
  } catch (error) {
    toast(error.message, true);
  }
}

function clearAiSettings() {
  saveAI({ provider: 'gemini', model: providers.gemini.model, key: '', base: '' });
  renderAiSettings();
  toast('Clave personal eliminada de esta pestaña.');
}

function clearResults() {
  if (!confirm('¿Borrar todos los resultados de estudiantes?')) return;
  state.results = [];
  localStorage.removeItem('bioaula_results');
  refreshStatsBadge();

  // Reimportar stats para limpiar la vista
  import('./stats.js').then(m => m.renderStats());
  toast('Resultados borrados');
}

function clearAll() {
  if (!confirm('¿Borrar todo?')) return;
  localStorage.clear();
  sessionStorage.clear();
  location.reload();
}

// ── Autenticación ─────────────────────────────────────────────────────────────

function initAuthUI() {
  const user = getUser();
  const nameEl = document.getElementById('nav-user-name');
  const loginLink = document.getElementById('nav-login-link');
  const registerLink = document.getElementById('nav-register-link');
  const sep = document.getElementById('nav-auth-sep');
  const logoutBtn = document.getElementById('nav-logout-btn');

  if (user) {
    nameEl.textContent = `${user.nombre} (${user.rol})`;
    nameEl.style.display = 'inline';
    loginLink.style.display = 'none';
    sep.style.display = 'none';
    registerLink.style.display = 'none';
    logoutBtn.style.display = 'inline';
    applyPermissions();
    if (user.rol === 'estudiante') switchView('estudiante');
    if (user.rol === 'profesor' || user.rol === 'admin') {
      loadTeacherQuizzes();
    }
  } else {
    nameEl.style.display = 'none';
    loginLink.style.display = 'inline';
    sep.style.display = 'inline';
    registerLink.style.display = 'inline';
    logoutBtn.style.display = 'none';
  }

  // Verificar que el token siga siendo válido al cargar
  if (getToken()) {
    fetchMe().then(u => {
      if (!u && user) { initAuthUI(); }
    });
  }
}

// ── API pública global (usada por onclick en el HTML) ─────────────────────────

window.BioAula = {
  // Auth
  clearAiSettings,
  continueWithoutKey: () => showApp(),
  clearResults,
  clearAll,
  authLogin: login,
  authRegister: register,
  authLogout: logout,
  authUser: getUser,
  authHasRole: hasRole,

  // Navegación
  switchView,
  switchMatTab,
  toast,

  // Archivos
  onDragOver,
  onDragLeave,
  onDrop,
  handleFiles: e => handleFiles(e.files),

  // Generación y gestión docente
  generateAll,
  regenerateQuiz,
  copyShareLink,
  openStudentMode,
  showQR,
  renderShareLink,
  loadTeacherQuizzes,
  selectTeacherQuiz,

  // Quiz (estudiante)
  startQuiz,
  retakeQuiz,

  // UI
  toggleStudentDetail,

  // Reports
  downloadReport,

  // Admin
  openCreateUserModal,
  editUser,
  deleteUser,
  saveUser,
  closeUserModal,
  onAdminFilter,
};
