// AutoRAG Lite hybrid retrieval: one resident createAutoRAGLite instance, no model call.
import os from 'node:os';
import path from 'node:path';
import { createAutoRAGLite } from '@autorag/librarian';
import { logCall } from './calllog.js';
import { loadCorpus, getFile } from './corpus.js';

export function autoragConfigPath() {
  return process.env.AUTORAG_CONFIG || path.join(os.homedir(), 'refundshield-index-tei', 'config.qwen.json');
}

let lite = null;
let initPromise = null;

/** The resident Lite runtime (also used by report.js). */
export function getLite() {
  if (!lite) {
    process.env.AUTORAG_CONFIG = autoragConfigPath();
    // readOnly: the config is resolved without writing, migrating or locking it
    lite = createAutoRAGLite({ readOnly: true });
  }
  return lite;
}

export function initRetriever() {
  if (!initPromise) {
    initPromise = (async () => {
      loadCorpus();
      getLite();
    })().catch((e) => {
      initPromise = null;
      throw e;
    });
  }
  return initPromise;
}

/** Absolute source path (under <home>/refundshield-data or data/) -> relPath in the corpus, or null. */
export function sourceToRelPath(source) {
  if (!source) return null;
  const corpus = loadCorpus();
  const parts = String(source).replace(/\\/g, '/').normalize('NFC').split('/').filter(Boolean);
  for (let take = Math.min(3, parts.length); take >= 2; take--) {
    const rel = parts.slice(-take).join('/');
    if (corpus.files.has(rel)) return rel;
  }
  return null;
}

function toHit(r) {
  const relPath = sourceToRelPath(r.source) || sourceToRelPath(r.metadata?.virtualPath);
  if (!relPath) return null;
  const f = getFile(relPath);
  const total = f.lines.length;
  let lineStart = Number.isInteger(r.metadata?.lineNumber) ? r.metadata.lineNumber : null;
  let lineEnd = Number.isInteger(r.metadata?.lineEnd) ? r.metadata.lineEnd : lineStart;
  if (lineStart == null) {
    lineStart = 1;
    lineEnd = total;
  }
  lineStart = Math.min(Math.max(1, lineStart), total);
  lineEnd = Math.min(Math.max(lineStart, lineEnd), total);
  return {
    relPath,
    lineStart,
    lineEnd,
    score: typeof r.score === 'number' ? r.score : 0,
    // text is re-read from the original file, not taken from the index chunk
    text: f.lines.slice(lineStart - 1, lineEnd).join('\n'),
  };
}

/**
 * -> { hits, unsearched, ms }. `unsearched` non-empty means a surface did not run:
 * the pipeline must show "검색 실패", not "근거 없음". A thrown backend error is
 * also reported as one unsearched entry instead of throwing.
 */
export async function retrieve(query, { topK = 10 } = {}) {
  const t0 = performance.now();
  try {
    await initRetriever();
    const out = await getLite().retrieve(String(query), { topK });
    const hits = [];
    let unmapped = 0;
    for (const r of out.results || []) {
      const h = toHit(r);
      if (h) hits.push(h);
      else unmapped++;
    }
    const unsearched = Array.isArray(out.unsearched) ? out.unsearched : [];
    const ms = Math.round(performance.now() - t0);
    logCall({
      kind: 'autorag-lite', model: null, purpose: 'retrieve', ms, ok: unsearched.length === 0,
      error: unsearched.length ? `unsearched: ${unsearched.map((u) => u.surface).join(', ')}` : null,
      meta: { query: String(query).slice(0, 200), topK, hits: hits.length, unmapped, unsearched: unsearched.length, diagnostics: (out.diagnostics || []).map((d) => d.code) },
    });
    return { hits, unsearched, ms };
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    logCall({ kind: 'autorag-lite', model: null, purpose: 'retrieve', ms, ok: false, error: e, meta: { query: String(query).slice(0, 200), topK } });
    return { hits: [], unsearched: [{ surface: 'minsync', methods: [], reason: String(e?.message || e).slice(0, 500) }], ms };
  }
}

/**
 * Hits -> line-numbered blocks, one per file, in order of the best hit.
 * A file shorter than `wholeFileIfLinesUnder` lines is given whole (headers included);
 * otherwise the hit ranges ±pad are given.
 */
export function buildBlocks(hits, { pad = 0, wholeFileIfLinesUnder = 60 } = {}) {
  const byFile = new Map();
  for (const h of hits || []) {
    const f = getFile(h.relPath);
    if (!f) continue;
    let set = byFile.get(f.relPath);
    if (!set) byFile.set(f.relPath, (set = new Set()));
    const total = f.lines.length;
    if (total < wholeFileIfLinesUnder) {
      for (let n = 1; n <= total; n++) set.add(n);
    } else {
      const from = Math.max(1, (h.lineStart ?? 1) - pad);
      const to = Math.min(total, (h.lineEnd ?? h.lineStart ?? total) + pad);
      for (let n = from; n <= to; n++) set.add(n);
    }
  }
  const blocks = [];
  for (const [relPath, set] of byFile) {
    const f = getFile(relPath);
    blocks.push({
      relPath,
      title: f.title,
      noticeNo: f.noticeNo,
      effectiveDate: f.effectiveDate,
      edition: f.edition,
      tableId: f.tableId,
      lines: [...set].sort((a, b) => a - b).map((n) => ({ n, text: f.lines[n - 1] })),
    });
  }
  return blocks;
}
