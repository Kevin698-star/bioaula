"""Adaptadores para proveedores con destinos HTTPS definidos por BioAula."""
import json
import urllib.error
import urllib.request


CHAT_URLS = {
    'openai': 'https://api.openai.com/v1/chat/completions',
    'groq': 'https://api.groq.com/openai/v1/chat/completions',
    'openrouter': 'https://openrouter.ai/api/v1/chat/completions',
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def generate(provider, model, key, prompt, system, parts, json_output):
    headers = {'Content-Type': 'application/json'}
    if provider == 'gemini':
        url = f'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent'
        headers['x-goog-api-key'] = key
        body = {
            'contents': [{'role': 'user', 'parts': [*parts, {'text': prompt}]}],
            'generationConfig': {'maxOutputTokens': 8192},
        }
        if system:
            body['systemInstruction'] = {'parts': [{'text': system}]}
        if json_output:
            body['generationConfig']['responseMimeType'] = 'application/json'
    else:
        content = [{'type': 'text', 'text': prompt}]
        for part in parts:
            if 'text' in part:
                content.append({'type': 'text', 'text': part['text']})
                continue
            file = part['inlineData']
            mime, encoded = file['mimeType'], file['data']
            if provider == 'anthropic':
                kind = 'document' if mime == 'application/pdf' else 'image'
                content.append({'type': kind, 'source': {'type': 'base64', 'media_type': mime, 'data': encoded}})
            elif mime == 'application/pdf':
                raise ValueError('Convierte este PDF a texto o elige Gemini o Claude para leerlo directamente.')
            else:
                content.append({'type': 'image_url', 'image_url': {'url': f'data:{mime};base64,{encoded}'}})
        user_content = content if any(part['type'] != 'text' for part in content) else '\n\n'.join(
            part['text'] for part in content
        )
        messages = [{'role': 'user', 'content': user_content}]
        body = {'model': model, 'messages': messages}
        headers['Authorization'] = f'Bearer {key}'
        if provider == 'anthropic':
            url = 'https://api.anthropic.com/v1/messages'
            headers['anthropic-version'] = '2023-06-01'
            headers['x-api-key'] = key
            del headers['Authorization']
            body['max_tokens'] = 8192
            if system:
                body['system'] = system
        else:
            url = CHAT_URLS[provider]
            if system:
                messages.insert(0, {'role': 'system', 'content': system})

    request = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method='POST')
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=50) as response:
        data = json.loads(response.read(2 * 1024 * 1024))
    if provider == 'gemini':
        blocks = data['candidates'][0]['content']['parts']
        return ''.join(block.get('text', '') for block in blocks if not block.get('thought'))
    if provider == 'anthropic':
        return ''.join(block['text'] for block in data['content'] if block['type'] == 'text')
    return data['choices'][0]['message']['content']
