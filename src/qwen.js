// Qwen (DashScope, OpenAI-compatible chat completions). fetch + retries + timeout.
import { logCall } from './calllog.js';

export const QWEN_MODEL = process.env.QWEN_MODEL || 'qwen4-max';
export const QWEN_BASE_URL = (process.env.QWEN_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');

// Per-step model: a lighter model can take the steps that do not read the standard's rows.
// QWEN_MODEL_STRUCTURE / QWEN_MODEL_JUDGE / QWEN_MODEL_MESSAGE / QWEN_MODEL_EVIDENCE override QWEN_MODEL for that step.
const STEP_ENV = [
  [/^상황 구조화/, 'QWEN_MODEL_STRUCTURE'],
  [/^행 판별/, 'QWEN_MODEL_JUDGE'],
  [/^업체 메시지/, 'QWEN_MODEL_MESSAGE'],
  [/내 자료/, 'QWEN_MODEL_EVIDENCE'],
];
export function modelFor(purpose) {
  const hit = STEP_ENV.find(([re]) => re.test(String(purpose || '')));
  return (hit && process.env[hit[1]]) || QWEN_MODEL;
}

// Thinking per step. A call passes thinking:false for steps that only copy values out of the text
// (structuring, the vendor message); the row judge keeps the model default.
// QWEN_THINK_STRUCTURE / _JUDGE / _MESSAGE / _EVIDENCE = on | off | <token budget> overrides the call's choice.
export function thinkingFor(purpose, thinking) {
  const hit = STEP_ENV.find(([re]) => re.test(String(purpose || '')));
  const env = hit ? process.env[hit[1].replace('QWEN_MODEL_', 'QWEN_THINK_')] : null;
  const v = env != null && env !== '' ? env : thinking;
  if (v === false || v === 'off' || v === '0') return { enable_thinking: false };
  if (v === true || v === 'on') return { enable_thinking: true };
  const n = Number(v);
  if (Number.isInteger(n) && n > 0) return { enable_thinking: true, thinking_budget: n };
  return {};
}

const TIMEOUT_MS = Number(process.env.QWEN_TIMEOUT_MS || 120000);
const MAX_ATTEMPTS = 4;
const BACKOFF_MS = [1000, 3000, 8000];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class QwenError extends Error {
  constructor(message, { status = null, retryable = false } = {}) {
    super(message);
    this.name = 'QwenError';
    this.status = status;
    this.retryable = retryable;
  }
}

async function postOnce(body) {
  const key = process.env.DASHSCOPE_API_KEY;
  if (!key) throw new QwenError('DASHSCOPE_API_KEY is not set', { retryable: false });
  let res;
  try {
    res = await fetch(`${QWEN_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const what = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `timeout after ${TIMEOUT_MS} ms` : `network error: ${e?.cause?.code || e?.message || e}`;
    throw new QwenError(what, { retryable: true });
  }
  if (!res.ok) {
    let detail = '';
    // 401/403 bodies are not echoed: status only.
    if (res.status !== 401 && res.status !== 403) {
      try {
        detail = (await res.text()).slice(0, 300);
      } catch {
        detail = '';
      }
    }
    throw new QwenError(`HTTP ${res.status}${detail ? ` ${detail}` : ''}`, {
      status: res.status,
      retryable: res.status === 429 || res.status === 408 || res.status >= 500,
    });
  }
  let json;
  try {
    json = await res.json();
  } catch (e) {
    throw new QwenError(`bad response body: ${e?.message || e}`, { retryable: true });
  }
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.length === 0) {
    throw new QwenError(`empty completion (finish_reason=${json?.choices?.[0]?.finish_reason ?? 'unknown'})`, { retryable: true });
  }
  return { content, usage: json.usage ?? null, finishReason: json?.choices?.[0]?.finish_reason ?? null };
}

async function chat({ purpose, system, user, temperature = 0, maxTokens, json, thinking }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: user });
  const model = modelFor(purpose);
  const body = { model, messages, temperature };
  if (maxTokens) body.max_tokens = maxTokens;
  Object.assign(body, thinkingFor(purpose, thinking));
  // Measured on qwen4-max (2026-12-10): with thinking off, response_format json_object returns only the first
  // array of the object (16 tokens) and stops. Without it the same prompt returns the whole object, so the
  // format is left to the prompt and parseJSONLoose when thinking is off.
  if (json && body.enable_thinking !== false) body.response_format = { type: 'json_object' };

  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const t0 = performance.now();
    try {
      const out = await postOnce(body);
      logCall({
        kind: 'qwen', model, purpose, ms: performance.now() - t0, ok: true, usage: out.usage,
        meta: { attempt, json: !!json, finishReason: out.finishReason, thinking: body.enable_thinking === false ? 'off' : body.thinking_budget ?? 'default' },
      });
      return out;
    } catch (e) {
      lastError = e;
      logCall({
        kind: 'qwen', model, purpose, ms: performance.now() - t0, ok: false, error: e,
        meta: { attempt, status: e?.status ?? null, willRetry: !!e?.retryable && attempt < MAX_ATTEMPTS },
      });
      if (!e?.retryable || attempt === MAX_ATTEMPTS) break;
      await sleep(BACKOFF_MS[attempt - 1] ?? 8000);
    }
  }
  throw lastError;
}

function parseJSONLoose(text) {
  let s = String(text).trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
    throw new Error('model output is not JSON');
  }
}

/** Returns the parsed JSON object. Throws after network retries and one extra try on a parse failure. */
export async function chatJSON({ purpose, system, user, temperature = 0, maxTokens, thinking } = {}) {
  // response_format json_object requires the word "JSON" in the prompt.
  const mentions = /json/i.test(`${system || ''}\n${user || ''}`);
  const sys = mentions ? system : `${system ? system + '\n\n' : ''}Respond with a single JSON object only.`;
  let lastError;
  for (let i = 0; i < 2; i++) {
    const out = await chat({ purpose, system: sys, user, temperature, maxTokens, json: true, thinking });
    try {
      return parseJSONLoose(out.content);
    } catch (e) {
      // kind and position only: the engine's message can quote the response text (personal documents)
      const pos = String(e?.message ?? '').match(/position\s+(\d+)/i)?.[1];
      lastError = new QwenError(`JSON parse failed (${purpose || 'chatJSON'}): ${e?.name || 'Error'}${pos ? ` at position ${pos}` : ''}`);
      logCall({ kind: 'qwen', model: modelFor(purpose), purpose, ms: 0, ok: false, error: lastError, meta: { parseFailure: true, try: i + 1 } });
    }
  }
  throw lastError;
}

export async function chatText({ purpose, system, user, temperature = 0, maxTokens, thinking } = {}) {
  const out = await chat({ purpose, system, user, temperature, maxTokens, json: false, thinking });
  return out.content;
}
