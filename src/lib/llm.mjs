import { loadSettings } from '../config.mjs';

/**
 * Stateful stream filter that strips <think>...</think> blocks even when
 * opening or closing tags are split across SSE chunks.
 */
export class ThinkStreamFilter {
  constructor() {
    this.inThink = false;
    this.carry = '';
  }

  push(chunk) {
    if (!chunk) return '';
    let text = this.carry + chunk;
    this.carry = '';
    let out = '';

    while (text.length > 0) {
      if (this.inThink) {
        const endIdx = text.indexOf('</think>');
        if (endIdx >= 0) {
          text = text.slice(endIdx + 8);
          this.inThink = false;
        } else {
          const keep = Math.min(7, text.length);
          this.carry = text.slice(text.length - keep);
          break;
        }
      } else {
        const startIdx = text.indexOf('<think>');
        if (startIdx >= 0) {
          out += text.slice(0, startIdx);
          text = text.slice(startIdx + 7);
          this.inThink = true;
        } else {
          let partialLen = 0;
          const openTag = '<think>';
          for (let len = Math.min(openTag.length - 1, text.length); len >= 1; len--) {
            if (text.endsWith(openTag.slice(0, len))) {
              partialLen = len;
              break;
            }
          }
          if (partialLen > 0) {
            out += text.slice(0, text.length - partialLen);
            this.carry = text.slice(text.length - partialLen);
          } else {
            out += text;
          }
          break;
        }
      }
    }
    return out;
  }

  flush() {
    if (this.inThink) {
      this.carry = '';
      return '';
    }
    const rest = this.carry;
    this.carry = '';
    return rest;
  }
}

export function stripThinkBlocks(text) {
  if (!text) return '';
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '').trim();
}

async function singleChatAttempt({
  url,
  headers,
  model,
  messages,
  temperature,
  maxTokens,
  onDelta,
  signal
}) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true
      })
    });
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw new Error('Cancelled');
    }
    const detail = err?.cause?.code || err?.cause?.message || err?.message || 'Network error';
    throw new Error(`تعذر الاتصال بخادم النموذج اللغوي (${url}): ${detail}`);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`LLM request failed (${res.status}): ${errText.slice(0, 400)}`);
    err.status = res.status;
    err.retryable = res.status >= 500 || res.status === 429;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') && !res.body) {
    const json = await res.json();
    const raw = json?.choices?.[0]?.message?.content || '';
    const clean = stripThinkBlocks(raw);
    if (onDelta && clean) onDelta(clean);
    return { clean, rawLen: raw.length, finishReason: json?.choices?.[0]?.finish_reason || null };
  }

  if (contentType.includes('application/json')) {
    const json = await res.json();
    if (json?.error) {
      const err = new Error(`LLM error: ${json.error.message || JSON.stringify(json.error)}`);
      err.retryable = true;
      throw err;
    }
    const raw = json?.choices?.[0]?.message?.content || '';
    const clean = stripThinkBlocks(raw);
    if (onDelta && clean) onDelta(clean);
    return { clean, rawLen: raw.length, finishReason: json?.choices?.[0]?.finish_reason || null };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const filter = new ThinkStreamFilter();
  let sseBuffer = '';
  let fullClean = '';
  let rawLen = 0;
  let finishReason = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });

    let lineEnd;
    while ((lineEnd = sseBuffer.indexOf('\n')) >= 0) {
      const line = sseBuffer.slice(0, lineEnd).trim();
      sseBuffer = sseBuffer.slice(lineEnd + 1);
      if (!line || !line.startsWith('data:')) continue;

      const dataStr = line.slice(5).trim();
      if (dataStr === '[DONE]') continue;

      let parsed;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        continue;
      }

      if (parsed?.error) {
        const msg = parsed.error.message || JSON.stringify(parsed.error);
        const err = new Error(`خطأ من النموذج اللغوي: ${msg}`);
        err.retryable = true;
        throw err;
      }

      const choice = parsed?.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        rawLen += delta.length;
        const cleanChunk = filter.push(delta);
        if (cleanChunk) {
          fullClean += cleanChunk;
          if (onDelta) onDelta(cleanChunk);
        }
      }
    }
  }

  const tail = filter.flush();
  if (tail) {
    fullClean += tail;
    if (onDelta) onDelta(tail);
  }

  return { clean: fullClean.trim(), rawLen, finishReason };
}

/**
 * Stream OpenAI-compatible /chat/completions with <think> block stripping
 * and automatic retry on transient 5xx/429 or empty thinking-truncated output.
 */
export async function streamChatCompletion({
  messages,
  temperature = 0.7,
  maxTokens = 4096,
  onDelta,
  onReset,
  signal
}) {
  const settings = loadSettings();
  const baseUrl = (settings.llmBaseUrl || 'http://127.0.0.1:31415/v1').replace(/\/+$/, '');
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const model = settings.llmModel || 'auto';

  const headers = {
    'Content-Type': 'application/json'
  };
  if (settings.llmApiKey) {
    headers['Authorization'] = `Bearer ${settings.llmApiKey}`;
  }

  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw new Error('Cancelled');
    if (attempt > 1 && onReset) onReset();
    try {
      const result = await singleChatAttempt({
        url,
        headers,
        model,
        messages,
        temperature,
        maxTokens,
        onDelta,
        signal
      });
      if (result.clean) {
        return result.clean;
      }
      const reason =
        result.rawLen > 0
          ? `استنفد النموذج حد الرموز داخل <think> (finish_reason=${result.finishReason || 'unknown'})`
          : `أرجع النموذج استجابة فارغة (finish_reason=${result.finishReason || 'unknown'})`;
      lastErr = new Error(reason);
      lastErr.retryable = true;
    } catch (err) {
      if (err.message === 'Cancelled' || signal?.aborted) throw err;
      lastErr = err;
      if (!err.retryable || attempt >= maxAttempts) {
        throw err;
      }
    }
    await new Promise((r) => setTimeout(r, 600));
  }

  throw lastErr || new Error('فشل الاتصال بالنموذج اللغوي.');
}
