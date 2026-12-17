export const questionLabels = Object.freeze({
  multiple: 'Selección múltiple',
  verdadero_falso: 'Verdadero o falso',
  unir: 'Unir conceptos',
  completar: 'Completar',
});

export function questionType(question) {
  return Object.hasOwn(questionLabels, question.tipo) ? question.tipo : 'multiple';
}

function normalize(text) {
  return text.toLocaleLowerCase('es').normalize('NFKD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ');
}

const TRUE_FALSE_OPTIONS = ['Verdadero', 'Falso'];

function truthIndex(value) {
  if (value === true) return 0;
  if (value === false) return 1;
  if (typeof value !== 'string') return undefined;
  const text = normalize(value);
  if (['verdadero', 'true', 'v'].includes(text)) return 0;
  if (['falso', 'false', 'f'].includes(text)) return 1;
  return undefined;
}

export function normalizeGeneratedQuestion(question) {
  if (question.tipo === 'unir') return normalizeMatchingQuestion(question);
  if (question.tipo !== 'verdadero_falso') return question;
  const answer = question.correcta;
  let correct = truthIndex(answer);
  if (correct === undefined) {
    const index = typeof answer === 'string' && /^[01]$/.test(answer.trim()) ? Number(answer) : answer;
    if (index !== 0 && index !== 1) return question;
    const options = question.opciones ?? TRUE_FALSE_OPTIONS;
    if (!Array.isArray(options) || options.length !== 2) return question;
    const order = options.map(truthIndex);
    if (order.includes(undefined) || order[0] === order[1]) return question;
    correct = order[index];
  }
  return { ...question, opciones: [...TRUE_FALSE_OPTIONS], correcta: correct };
}

function normalizeMatchingQuestion(question) {
  const { terminos, opciones, correcta } = question;
  if (!Array.isArray(terminos) || !Array.isArray(opciones) ||
      opciones.length < 2 || terminos.length !== opciones.length ||
      ![...terminos, ...opciones].every(text => typeof text === 'string' && text.trim())) return question;

  const terms = terminos.map(normalize);
  const options = opciones.map(normalize);
  if (new Set(terms).size !== terms.length || new Set(options).size !== options.length) return question;

  let answers = correcta;
  if (correcta && typeof correcta === 'object' && !Array.isArray(correcta)) {
    const pairs = new Map(Object.entries(correcta).map(([term, answer]) => [normalize(term), answer]));
    if (pairs.size !== terms.length || Object.keys(correcta).length !== terms.length ||
        !terms.every(term => pairs.has(term))) return question;
    answers = terms.map(term => pairs.get(term));
  }
  if (!Array.isArray(answers) || answers.length !== options.length) return question;

  const numeric = answers.map(answer =>
    typeof answer === 'string' && /^\d+$/.test(answer.trim()) ? Number(answer) : answer);
  const isPermutation = indices => indices.every(index => Number.isInteger(index) &&
    index >= 0 && index < options.length) && new Set(indices).size === options.length;
  if (isPermutation(answers)) return answers === correcta ? question : { ...question, correcta: answers };

  const byText = answers.map(answer => typeof answer === 'string' ? options.indexOf(normalize(answer)) : -1);
  const numbered = isPermutation(numeric) ? numeric
    : numeric.every(Number.isInteger) ? numeric.map(index => index - 1) : [];
  const textMatches = isPermutation(byText);
  const numberMatches = isPermutation(numbered);
  if (textMatches && numberMatches && byText.some((index, i) => index !== numbered[i])) return question;
  if (textMatches) return { ...question, correcta: byText };
  if (numberMatches) return { ...question, correcta: numbered };
  return question;
}

export function isCorrect(question, selected) {
  const kind = questionType(question);
  if (kind === 'completar') {
    return question.correcta.some(answer => normalize(answer) === normalize(selected));
  }
  if (kind === 'unir') {
    return question.correcta.every((answer, index) => answer === selected[index]);
  }
  return selected === question.correcta;
}

export function formatAnswer(question, value) {
  if (value === undefined || value === null) return '';
  if (question.tipo === 'completar') return Array.isArray(value) ? value.join(' / ') : value;
  if (question.tipo === 'unir') {
    return question.terminos.map((term, index) => `${term} → ${question.opciones[value[index]]}`).join(' · ');
  }
  return question.opciones?.[value] ?? '';
}
