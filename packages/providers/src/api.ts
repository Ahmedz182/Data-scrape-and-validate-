import type { ExtractionAdapter } from '../../extraction/src/index.js';
import type { ProviderProfile } from './profile.js';
import { extractionInstructions, extractionPrompt, outputSchemaFor, parseFactResponse } from './protocol.js';

export function apiAdapter(profile: Extract<ProviderProfile, { kind: 'api' }>, id: string,
  environment: Record<string, string | undefined>, transport: typeof fetch): ExtractionAdapter {
  const key = environment[profile.credentialEnv];
  if (!key || /[\r\n]/.test(key)) throw new Error('Provider API credential is missing or invalid');
  return { id, async extract(request, options) {
    const prompt = extractionPrompt(request);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    let url: string;
    let payload: unknown;
    if (profile.provider === 'openai') {
      url = 'https://api.openai.com/v1/responses';
      headers.authorization = 'Bearer ' + key;
      payload = { model: profile.model, store: false, tools: [], max_output_tokens: profile.maxOutputTokens,
        instructions: extractionInstructions, input: prompt,
        text: { format: { type: 'json_schema', name: 'candidate_facts', strict: true, schema: outputSchemaFor(request) } } };
    } else if (profile.provider === 'anthropic') {
      url = 'https://api.anthropic.com/v1/messages';
      headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01';
      payload = { model: profile.model, max_tokens: profile.maxOutputTokens, system: extractionInstructions,
        messages: [{ role: 'user', content: prompt }] };
    } else {
      url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(profile.model) + ':generateContent';
      headers['x-goog-api-key'] = key;
      payload = { systemInstruction: { parts: [{ text: extractionInstructions }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: profile.maxOutputTokens, responseMimeType: 'application/json' } };
    }
    const body = JSON.stringify(payload);
    if (Buffer.byteLength(body) > profile.maxInputBytes) throw new Error('Provider request byte budget exceeded');
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(profile.timeoutMs)]);
    let response: Response;
    try { response = await transport(url, { method: 'POST', headers, body, signal, redirect: 'error' }); }
    catch { throw new Error('Provider request failed'); }
    if (!response.ok) { await response.body?.cancel(); throw new Error('Provider HTTP request failed (' + response.status + ')'); }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Provider response body missing');
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > profile.maxResponseBytes) throw new Error('Provider response byte budget exceeded');
        chunks.push(chunk.value);
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('Provider returned invalid JSON'); }
    let text: string;
    if (profile.provider === 'openai') {
      if (data.status !== 'completed' || !Array.isArray(data.output) || data.output.some((item: Record<string, unknown>) => item.type !== 'message' && item.type !== 'reasoning')) throw new Error('Provider response incomplete or attempted tools');
      const content = data.output.filter((item: Record<string, unknown>) => item.type === 'message').flatMap((item: { content: unknown[] }) => item.content ?? []);
      if (content.some((item: Record<string, unknown>) => item.type !== 'output_text') || !content.length) throw new Error('Provider refused or returned no text');
      text = content.map((item: { text: string }) => item.text).join('');
    } else if (profile.provider === 'anthropic') {
      if (data.stop_reason !== 'end_turn' || !Array.isArray(data.content) || data.content.some((item: Record<string, unknown>) => item.type !== 'text')) throw new Error('Provider response incomplete or attempted tools');
      text = data.content.map((item: { text: string }) => item.text).join('');
    } else {
      const candidate = data.candidates?.[0];
      if (data.candidates?.length !== 1 || candidate?.finishReason !== 'STOP' || !Array.isArray(candidate.content?.parts) || candidate.content.parts.some((part: Record<string, unknown>) => typeof part.text !== 'string' || part.functionCall)) throw new Error('Provider response incomplete or attempted tools');
      text = candidate.content.parts.map((part: { text: string }) => part.text).join('');
    }
    try { return parseFactResponse(text); } catch { throw new Error('Provider returned invalid candidate facts'); }
  } };
}
