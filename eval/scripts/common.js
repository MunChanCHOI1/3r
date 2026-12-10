// Shared helpers for the eval runners. Nothing here prints question or gold text.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PROMPT_FILE = path.join(REPO, 'eval', 'scripts', 'prompt_0a_A.txt');

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      if (out[k] === undefined) out[k] = v;
      else out[k] = [].concat(out[k], v);
    } else out._.push(a);
  }
  return out;
}

export const asList = (v) => (v === undefined ? [] : [].concat(v));

export function readJsonl(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

// Questions from one or more files, in the order given. Each: { id, question, set }.
export function loadQuestions(files, { ids, limit } = {}) {
  let all = [];
  for (const f of files) {
    const set = path.basename(f).replace(/\.jsonl$/, '');
    for (const q of readJsonl(f)) all.push({ id: q.id, question: q.question, set });
  }
  if (ids && ids.length) all = all.filter((q) => ids.includes(q.id));
  if (limit) all = all.slice(0, Number(limit));
  return all;
}

export function fixedPrompt() {
  return fs.readFileSync(PROMPT_FILE, 'utf8').trim();
}

// The exact text rows 0a and A receive.
export function buildQuestion(situation, prompt = fixedPrompt()) {
  return `${situation.trim()}\n\n${prompt}`;
}

export const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

export function runId(prefix = '') {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${prefix}${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Simple worker pool; fn(item, index) must not throw.
export async function pool(items, concurrency, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

// Console line with a timestamp; callers pass ids and numbers only.
export function log(...parts) {
  console.log(new Date().toISOString().slice(11, 19), ...parts);
}

export function updateSummary(file, patch) {
  let cur = {};
  try {
    cur = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  const next = { ...cur, ...patch, items: { ...(cur.items || {}), ...(patch.items || {}) } };
  writeJson(file, next);
  return next;
}
