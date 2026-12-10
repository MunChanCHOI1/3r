// Call log: in-memory ring + append to runs/calls.jsonl. Never stores keys or headers.
// The whole record (error, usage, meta, nested values) is masked before it is stored, emitted or written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// CALLLOG_FILE lets a test write somewhere else than the real log.
const LOG_FILE = process.env.CALLLOG_FILE ? path.resolve(process.env.CALLLOG_FILE) : path.join(ROOT, 'runs', 'calls.jsonl');
const MAX_KEEP = 5000;
const REDACTED = '[redacted]';
const SECRET_ENV = ['DASHSCOPE_API_KEY', 'GEMINI_API_KEY'];
const SECRET_KEY_RE = /authorization|api[-_]?key/i; // object keys that are dropped, whatever their value
const MAX_DEPTH = 8;

let seq = 0;
const calls = [];
const listeners = new Set();
let dirReady = false;

/** Mask secrets inside one string: env key values, "Bearer <token>", "sk-..." tokens. */
export function maskString(s) {
  let out = String(s);
  for (const name of SECRET_ENV) {
    const k = process.env[name];
    if (k && k.length >= 8) out = out.split(k).join(REDACTED);
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=\-]+/gi, REDACTED)
    .replace(/sk-[A-Za-z0-9_\-]{8,}/g, REDACTED);
}

/** Recursive copy with every string masked and secret-named keys dropped. JSON-safe (no cycles, no Error objects). */
export function maskDeep(value, depth = 0, seen = new WeakSet()) {
  if (value == null) return value;
  const t = typeof value;
  if (t === 'string') return maskString(value);
  if (t === 'number' || t === 'boolean') return value;
  if (t === 'bigint') return maskString(value.toString());
  if (t === 'function' || t === 'symbol') return undefined;
  if (value instanceof Error) return maskString(value.message ?? String(value));
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1, seen) ?? null);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k)) continue;
    const m = maskDeep(v, depth + 1, seen);
    if (m !== undefined) out[maskString(k)] = m;
  }
  return out;
}

function scrubError(value) {
  const s = maskString(typeof value === 'string' ? value : (value.message ?? String(value)));
  return s.length > 600 ? s.slice(0, 600) + '…' : s;
}

export function logCall({ kind, model = null, purpose = null, ms = null, ok = true, usage = null, error = null, meta = null } = {}) {
  const rec = {
    seq: ++seq,
    at: new Date().toISOString(),
    kind: maskDeep(kind),
    model: maskDeep(model),
    purpose: maskDeep(purpose),
    ms: ms == null ? null : Math.round(ms),
    ok: !!ok,
    usage: maskDeep(usage) ?? null,
    error: error ? scrubError(error) : null,
    meta: maskDeep(meta) ?? null,
  };
  calls.push(rec);
  if (calls.length > MAX_KEEP) calls.splice(0, calls.length - MAX_KEEP);
  try {
    if (!dirReady) {
      fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
      dirReady = true;
    }
    fs.appendFileSync(LOG_FILE, JSON.stringify(rec) + '\n', 'utf8');
  } catch {
    // the log file is best effort; the in-memory log is authoritative
  }
  for (const fn of listeners) {
    try {
      fn(rec);
    } catch {
      // a listener must not break the caller
    }
  }
  return rec;
}

export function getCalls({ sinceSeq = 0 } = {}) {
  return calls.filter((c) => c.seq > sinceSeq);
}

export function onCall(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentSeq() {
  return seq;
}
