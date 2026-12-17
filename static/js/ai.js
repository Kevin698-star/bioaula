import { getToken } from './auth.js';

export const providers = Object.freeze({
  gemini: { label: 'Google Gemini', model: 'gemini-2.5-flash' },
  openai: { label: 'OpenAI', model: 'gpt-4.1-mini' },
  anthropic: { label: 'Anthropic Claude', model: 'claude-sonnet-4-6' },
  groq: { label: 'Groq', model: 'llama-3.3-70b-versatile' },
  openrouter: { label: 'OpenRouter', model: 'openai/gpt-4.1-mini' },
  custom: { label: 'Proveedor compatible', model: '' },
});

export function customEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Escribe una URL base HTTPS válida.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Usa una URL base HTTPS sin credenciales ni parámetros.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (!url.pathname.endsWith('/chat/completions')) url.pathname += '/chat/completions';
  return url.href;
}

export async function requestAI(settings, prompt, system, parts, jsonOutput) {
  const headers = { 'Content-Type': 'application/json' };
  let url, body;
  if (!settings.key) {
    const token = getToken();
    if (!token) throw new Error('Configura un proveedor y una clave API en Ajustes.');
    url = '/api/execute-gemini';
    headers.Authorization = `Bearer ${token}`;
    body = { prompt, system, parts, jsonOutput };
  } else if (settings.provider === 'custom') {
    url = customEndpoint(settings.base);
    headers.Authorization = `Bearer ${settings.key}`;
    const content = [{ type: 'text', text: prompt }];
    for (const part of parts) {
      if (part.text) {
        content.push({ type: 'text', text: part.text });
      } else if (part.inlineData?.mimeType === 'application/pdf') {
        throw new Error('Convierte este PDF a texto o elige Gemini o Claude.');
      } else if (part.inlineData) {
        const { mimeType, data } = part.inlineData;
        content.push({ type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } });
      }
    }
    const messages = system ? [{ role: 'system', content: system }] : [];
    messages.push({
      role: 'user',
      content: content.every(part => part.type === 'text') ? content.map(part => part.text).join('\n\n') : content,
    });
    body = { model: settings.model, messages };
  } else {
    url = '/api/generate-ai';
    body = { provider: settings.provider, model: settings.model, key: settings.key, prompt, system, parts, jsonOutput };
  }
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'error',
      credentials: 'omit', signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw new Error(settings.provider === 'custom'
      ? 'No se pudo conectar con el proveedor. Verifica la URL y que permita solicitudes desde el navegador (CORS).'
      : 'No se pudo conectar con el servicio de IA.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = settings.provider === 'custom' ? '' : data.error || data.msg;
    throw new Error(message || `El proveedor respondió con el código ${response.status}.`);
  }
  const text = settings.provider === 'custom' ? data.choices?.[0]?.message?.content : data.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('El proveedor no devolvió texto.');
  return text;
}
