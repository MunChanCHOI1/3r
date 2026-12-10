// Call log: in-memory ring + append to runs/calls.jsonl. Never stores keys or headers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG_FILE = path.join(ROOT, 'runs', 'calls.jsonl');
const MAX_KEEP = 5000;

let seq = 0;
const calls = [];
const listeners = new Set();
let dirReady = false;

function scrub(value) {
  if (value == null) return value;
  let s = typeof value === 'string' ? value : (value.message ?? String(value));
  for (const name of ['DASHSCOPE_API_KEY', 'GEMINI_API_KEY']) {
    const k = process.env[name];
    if (k && k.length >= 6) s = s.split(k).join('<redacted>');
  }
  s = s.replace(/Bearer\s+[A-Za-z0-9._\-]+/g, 'Bearer <redacted>').replace(/sk-[A-Za-z0-9]{8,}/g, '<redacted>');
  return s.length > 600 ? s.slice(0, 600) + '…' : s;
}

export function logCall({ kind, model = null, purpose = null, ms = null, ok = true, usage = null, error = null, meta = null } = {}) {
  const rec = {
    seq: ++seq,
    at: new Date().toISOString(),
    kind,
    model,
    purpose,
    ms: ms == null ? null : Math.round(ms),
    ok: !!ok,
    usage: usage ?? null,
    error: error ? scrub(error) : null,
    meta: meta ?? null,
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
