// Corpus loader: the 93 .txt files under data/. Line numbers are 1-based, header lines included.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const REVISION_DATE = '2025-12-18';

const EDITION_BY_DIR = {
  'gosi-2025-14': 'current',
  'gosi-2024-32': 'previous',
  law: 'law',
  'gosi-continuing': 'continuing',
};
const OTHER_EDITION_DIR = { 'gosi-2025-14': 'gosi-2024-32', 'gosi-2024-32': 'gosi-2025-14' };

let cached = null;

export function dataDir(dir) {
  const d = dir || process.env.REFUND_DATA_DIR || path.join(ROOT, 'data');
  return path.isAbsolute(d) ? d : path.resolve(ROOT, d);
}

function walk(dir, base, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, base, out);
    else if (ent.isFile() && ent.name.toLowerCase().endsWith('.txt')) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
}

function slugOf(fileName) {
  // "b2-053-외식서비스업.txt" -> "외식서비스업"; "00-본문.txt" -> "00-본문"
  const stem = fileName.replace(/\.txt$/i, '');
  const m = stem.match(/^b\d+-\d{3}-(.+)$/);
  return (m ? m[1] : stem).normalize('NFC');
}

function parseFile(base, relPath) {
  let raw = fs.readFileSync(path.join(base, relPath), 'utf8');
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const lines = raw.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const head = (lines[0] || '').split(' / ').map((s) => s.trim());
  const dateM = (lines[0] || '').match(/시행\s*(\d{4})[-.]\s*(\d{1,2})[-.]\s*(\d{1,2})/);
  const collectedM = (lines[1] || '').match(/수집\s*(\d{4}-\d{2}-\d{2})/);
  const dir = relPath.split('/')[0];
  const fileName = relPath.split('/').pop();
  const tableM = fileName.match(/^(b\d+-\d{3})-/);
  return {
    relPath,
    lines,
    title: head[0] || fileName,
    noticeNo: head.length >= 2 ? head[1] : null,
    effectiveDate: dateM ? `${dateM[1]}-${dateM[2].padStart(2, '0')}-${dateM[3].padStart(2, '0')}` : null,
    edition: EDITION_BY_DIR[dir] || 'law',
    tableId: tableM ? tableM[1] : null,
    collectedAt: collectedM ? collectedM[1] : null,
    slug: slugOf(fileName),
    norm: null, // lazily built: normalized lines
  };
}

export function loadCorpus(dir) {
  if (cached && !dir) return cached;
  const base = dataDir(dir);
  if (cached && cached.dir === base) return cached;
  const rels = [];
  walk(base, base, rels);
  rels.sort();
  const files = new Map();
  for (const rel of rels) files.set(rel.normalize('NFC'), parseFile(base, rel));
  const corpus = { dir: base, files };
  cached = corpus;
  return corpus;
}

function rec(relPath) {
  if (!relPath) return null;
  const c = loadCorpus();
  return c.files.get(String(relPath).replace(/\\/g, '/').normalize('NFC')) || null;
}

export function getFile(relPath) {
  return rec(relPath);
}

export function getLine(relPath, n) {
  const f = rec(relPath);
  if (!f || !Number.isInteger(n) || n < 1 || n > f.lines.length) return null;
  return f.lines[n - 1];
}

/** Same table in the other edition. Matched by the table name, because table numbers shifted between editions (2024 b2-052 외식서비스업 = 2025 b2-053). */
export function counterpartOf(relPath) {
  const f = rec(relPath);
  if (!f) return null;
  const [dir] = f.relPath.split('/');
  const otherDir = OTHER_EDITION_DIR[dir];
  if (!otherDir) return null;
  for (const g of loadCorpus().files.values()) {
    if (g.relPath.startsWith(otherDir + '/') && g.slug === f.slug) return g.relPath;
  }
  return null;
}

/** Comparison form: NFKC, lower-case, no whitespace, no punctuation/symbols except "/" and "%". */
export function normalizeText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s​﻿]+/g, '')
    .replace(/[^\p{L}\p{N}/%]/gu, '');
}

function normLines(f) {
  if (!f.norm) f.norm = f.lines.map(normalizeText);
  return f.norm;
}

const MIN_QUOTE = 6;

/** A quote may contain an ellipsis; each part must then appear, in order of length, in the same line. */
function quoteParts(quote) {
  const parts = String(quote ?? '')
    .split(/…+|\.{3,}|\(중략\)|\[중략\]/)
    .map(normalizeText)
    .filter((p) => p.length >= MIN_QUOTE);
  if (parts.length) return parts;
  const whole = normalizeText(quote);
  return whole.length >= MIN_QUOTE ? [whole] : [];
}

function lineHas(normLine, parts) {
  return parts.every((p) => normLine.includes(p));
}

/** Line number where the quote is found within nearLine±tol (nearest first), else null. */
export function locateQuote(relPath, quote, nearLine, tol = 1) {
  const f = rec(relPath);
  if (!f || !Number.isInteger(nearLine)) return null;
  const parts = quoteParts(quote);
  if (!parts.length) return null;
  const nl = normLines(f);
  const order = [nearLine];
  for (let d = 1; d <= tol; d++) order.push(nearLine - d, nearLine + d);
  for (const n of order) {
    if (n >= 1 && n <= nl.length && lineHas(nl[n - 1], parts)) return n;
  }
  // a quote that runs across adjacent lines: check the joined window
  const from = Math.max(1, nearLine - tol);
  const to = Math.min(nl.length, nearLine + tol);
  if (from <= to) {
    const joined = nl.slice(from - 1, to).join('');
    if (lineHas(joined, parts)) {
      const first = parts[0];
      for (let n = from; n <= to; n++) {
        if (nl[n - 1].includes(first.slice(0, Math.min(first.length, MIN_QUOTE)))) return n;
      }
      return from;
    }
  }
  return null;
}

/** Line number of the first line containing the quote anywhere in the file, else null. */
export function findQuote(relPath, quote) {
  const f = rec(relPath);
  if (!f) return null;
  const parts = quoteParts(quote);
  if (!parts.length) return null;
  const nl = normLines(f);
  for (let i = 0; i < nl.length; i++) {
    if (lineHas(nl[i], parts)) return i + 1;
  }
  // quote spanning several lines: search the joined text and map the offset back to a line
  if (parts.length === 1) {
    const joined = nl.join('');
    const at = joined.indexOf(parts[0]);
    if (at >= 0) {
      let acc = 0;
      for (let i = 0; i < nl.length; i++) {
        acc += nl[i].length;
        if (at < acc) return i + 1;
      }
    }
  }
  return null;
}

/**
 * Numeric tokens literally present in the line, as written and in plain form:
 * "40%" -> "40"; "1/10" -> "1/10", "1", "10"; "1,000" -> "1,000", "1000"; "0.5" -> "0.5".
 */
export function numbersInLine(relPath, n) {
  const line = getLine(relPath, n);
  if (line == null) return [];
  return numbersInText(line);
}

export function numbersInText(text) {
  const s = String(text ?? '').normalize('NFKC');
  const out = [];
  const add = (t) => {
    if (t && !out.includes(t)) out.push(t);
  };
  const re = /\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?/g;
  let m;
  while ((m = re.exec(s))) {
    const tok = m[0].replace(/\s+/g, '');
    if (tok.includes('/')) {
      add(tok);
      for (const p of tok.split('/')) add(p);
    } else if (tok.includes(',')) {
      add(tok);
      add(tok.replace(/,/g, ''));
    } else {
      add(tok);
    }
  }
  return out;
}
