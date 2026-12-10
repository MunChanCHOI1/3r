// The user's connected personal data folder (MY_DATA_DIR) and its own AutoRAG workspace (runs/my-workspace/).
// The corpus index (~/refundshield-index*) is never refreshed or written from here: this module only READS
// the corpus config to derive a separate config whose workspacePath/memoryPath/searchPaths are local.
// Document text never goes into logCall (file names and counts only).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAutoRAGLite, AutoRAGAgent, buildAgentOptions, resolveConfigReadOnly } from '@autorag/librarian';
import { logCall } from './calllog.js';
import { normalizeText } from './corpus.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MY_DATA_DIR = path.resolve(ROOT, process.env.MY_DATA_DIR || path.join('examples', 'my-files'));
// MY_WORKSPACE_DIR lets a second server instance keep its own workspace (no shared writable state).
export const MY_WORKSPACE = process.env.MY_WORKSPACE_DIR ? path.resolve(ROOT, process.env.MY_WORKSPACE_DIR) : path.join(ROOT, 'runs', 'my-workspace');
export const MY_CONFIG = path.join(MY_WORKSPACE, 'config.json');
const BASE_CONFIG = process.env.AUTORAG_CONFIG_BASE || path.join(os.homedir(), 'refundshield-index-tei', 'config.qwen.json');
const TEXT_EXT = new Set(['.txt', '.md', '.csv', '.eml']);

const fwd = (p) => p.split(path.sep).join('/');

// The minsync binary already installed for the corpus workspace is used read-only through PATH
// (nothing is copied into or written to that folder; autoInstall stays off, so no build or download).
const CORPUS_BIN = path.join(path.dirname(BASE_CONFIG), '.autorag', 'bin');
if (fs.existsSync(path.join(CORPUS_BIN, process.platform === 'win32' ? 'minsync.exe' : 'minsync')) && !String(process.env.PATH || '').includes(CORPUS_BIN)) {
  process.env.PATH = `${CORPUS_BIN}${path.delimiter}${process.env.PATH || ''}`;
}
const isInsideProtected = (p) => /refundshield-(index|data|prep)/i.test(fwd(path.resolve(p)));

// ---------------------------------------------------------------- files

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

export function guessKind(relPath, firstLines = []) {
  const p = relPath.normalize('NFC');
  const [top] = p.split('/');
  const name = p.split('/').pop();
  if (/약관/.test(name)) return '약관';
  if (top === '계약서' || /계약서/.test(name)) return '계약서';
  if (top === '영수증' || /영수증|전표|이체|고지서|결제/.test(name)) return '영수증·결제내역';
  if (top === '카카오톡' || /^KakaoTalk/i.test(name)) return '대화 기록';
  if (top === '메일' || /\.eml$/i.test(name)) {
    const from = firstLines.find((l) => /^(보낸 사람|From)\s*[:：]/i.test(l)) || '';
    return /고객센터|상담|웨딩|피트니스|학원|항공|주식회사|\(주\)|센터|help|fit|booking|no-?reply/i.test(from) ? '업체 답장' : '기타';
  }
  return '기타';
}

function splitLines(raw) {
  let s = String(raw);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const lines = s.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Parsed-mirror text for a non-text file, if AutoRAG made one (searched by base name under the workspace). */
function mirrorTextFor(relPath) {
  const base = path.basename(relPath);
  for (const f of walk(MY_WORKSPACE, [])) {
    const b = path.basename(f);
    if ((b === `${base}.md` || b === `${base}.txt`) && fwd(f).includes(fwd(path.dirname(relPath)).split('/').pop() || '')) {
      try {
        return fs.readFileSync(f, 'utf8');
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** -> [{ relPath, name, kind }] for every file under MY_DATA_DIR (text files, plus others that have a parsed mirror). */
export function listMyFiles() {
  const out = [];
  for (const full of walk(MY_DATA_DIR, [])) {
    const relPath = fwd(path.relative(MY_DATA_DIR, full)).normalize('NFC');
    const ext = path.extname(full).toLowerCase();
    let head = [];
    if (TEXT_EXT.has(ext)) {
      try {
        head = splitLines(fs.readFileSync(full, 'utf8').slice(0, 2000)).slice(0, 8);
      } catch {
        continue;
      }
    }
    out.push({ relPath, name: path.basename(full), kind: guessKind(relPath, head) });
  }
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

/** Folder boundary: realpath of both, then a path-segment comparison (a sibling 'my-files-backup' fails). */
export function insideMyData(full, root = MY_DATA_DIR) {
  let real, base;
  try {
    real = fs.realpathSync.native(full);
    base = fs.realpathSync.native(root);
  } catch {
    return false;
  }
  const rel = path.relative(base, real);
  return rel !== '' && !path.isAbsolute(rel) && rel.split(/[\\/]/)[0] !== '..';
}

/** -> { relPath, name, kind, lines } | null. 1-based line numbers = index + 1. */
export function readMyFile(relPath) {
  const rel = fwd(String(relPath ?? '')).replace(/^\/+/, '').normalize('NFC');
  const full = path.resolve(MY_DATA_DIR, rel);
  if (!insideMyData(full)) return null;
  const ext = path.extname(full).toLowerCase();
  let raw = null;
  if (TEXT_EXT.has(ext)) raw = fs.readFileSync(full, 'utf8');
  else raw = mirrorTextFor(rel);
  if (raw == null || raw.includes('\u0000')) return null;
  const lines = splitLines(raw);
  return { relPath: rel, name: path.basename(full), kind: guessKind(rel, lines.slice(0, 8)), lines };
}

/** Resolve a path the AutoRAG index reports (absolute source, mirror path, virtual path) to relPath under MY_DATA_DIR. */
export function toMyRelPath(source) {
  if (!source) return null;
  let s = fwd(String(source)).normalize('NFC').replace(/\.(md)$/i, '');
  const root = fwd(MY_DATA_DIR).normalize('NFC');
  if (s.toLowerCase().startsWith(root.toLowerCase() + '/')) s = s.slice(root.length + 1);
  const known = new Set(listMyFiles().map((f) => f.relPath));
  if (known.has(s)) return s;
  const parts = s.split('/').filter(Boolean);
  for (let take = Math.min(3, parts.length); take >= 1; take--) {
    const rel = parts.slice(-take).join('/');
    if (known.has(rel)) return rel;
    if (take === 1) {
      const hit = [...known].find((k) => k.split('/').pop() === rel);
      if (hit) return hit;
    }
  }
  return null;
}

// ---------------------------------------------------------------- workspace

function writeConfig() {
  const base = JSON.parse(fs.readFileSync(BASE_CONFIG, 'utf8')); // read only
  const cfg = {
    ...base,
    searchPaths: [fwd(MY_DATA_DIR)],
    workspacePath: MY_WORKSPACE,
    memoryPath: path.join(MY_WORKSPACE, 'memory.json'),
    minSync: base.minSync ? { ...base.minSync, autoInstall: false } : base.minSync,
  };
  for (const p of [cfg.workspacePath, cfg.memoryPath, ...cfg.searchPaths]) {
    if (isInsideProtected(p)) throw new Error('refusing: personal workspace config points into a protected folder');
  }
  fs.mkdirSync(MY_WORKSPACE, { recursive: true });
  fs.writeFileSync(MY_CONFIG, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

function readMyConfigChecked() {
  if (!fs.existsSync(MY_CONFIG)) return null;
  const cfg = JSON.parse(fs.readFileSync(MY_CONFIG, 'utf8'));
  for (const p of [cfg.workspacePath, cfg.memoryPath, ...(cfg.searchPaths || [])]) {
    if (!p || isInsideProtected(p)) throw new Error('refusing: personal workspace config points into a protected folder');
  }
  return cfg;
}

const STATE_FILE = path.join(MY_WORKSPACE, 'setup-state.json');
let indexLock = null;

const withTimeout = (p, ms, what) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(t));
};

/**
 * One-time setup of the personal workspace: config + parsed mirrors (+ MinSync when it works without building
 * or downloading). -> { ok, ms, how: 'parsed+minsync' | 'parsed' | 'none', steps, error? }
 */
export function ensureMyWorkspace({ force = false, minsyncTimeoutMs = 90000 } = {}) {
  if (indexLock) return indexLock;
  indexLock = (async () => {
    const t0 = performance.now();
    const steps = {};
    if (!force && fs.existsSync(STATE_FILE)) {
      try {
        const st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        if (st.ok) return { ...st, ms: 0, cached: true };
      } catch {
        /* redo */
      }
    }
    let how = 'none';
    let error = null;
    try {
      writeConfig();
      const lite = createAutoRAGLite({ flags: { config: MY_CONFIG } });
      if (isInsideProtected(lite.config.workspacePath || '')) throw new Error('refusing: resolved workspace is protected');
      let t = performance.now();
      const pm = await withTimeout(lite.syncParsedMirrors(force), 120000, 'parsed mirror');
      steps.parsed = { ms: Math.round(performance.now() - t), summary: summarizeSync(pm) };
      how = 'parsed';
      t = performance.now();
      try {
        const ms = await withTimeout(lite.syncMinSync(), minsyncTimeoutMs, 'minsync');
        steps.minsync = { ms: Math.round(performance.now() - t), summary: summarizeSync(ms) };
        if (ms) how = 'parsed+minsync';
      } catch (e) {
        steps.minsync = { ms: Math.round(performance.now() - t), error: String(e?.message || e).slice(0, 300) };
      }
    } catch (e) {
      error = String(e?.message || e).slice(0, 300);
    }
    const out = { ok: how !== 'none', how, ms: Math.round(performance.now() - t0), steps, files: listMyFiles().length, error };
    try {
      fs.writeFileSync(STATE_FILE, JSON.stringify(out, null, 2), 'utf8');
    } catch {
      /* ignore */
    }
    logCall({ kind: 'autorag-lite', purpose: '내 자료 색인(parsed mirror)', ms: out.ms, ok: out.ok, error: error ? new Error(error) : null, meta: { how, files: out.files } });
    return out;
  })().finally(() => {
    indexLock = null;
  });
  return indexLock;
}

function summarizeSync(r) {
  if (!r || typeof r !== 'object') return r ?? null;
  const o = {};
  for (const [k, v] of Object.entries(r)) {
    if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length < 80)) o[k] = v;
    else if (Array.isArray(v)) o[k] = v.length;
  }
  return o;
}

// ---------------------------------------------------------------- search (Lite)

let myLite = null;
function getMyLite() {
  if (!myLite) {
    if (!readMyConfigChecked()) return null;
    myLite = createAutoRAGLite({ flags: { config: MY_CONFIG }, readOnly: true });
  }
  return myLite;
}

/** -> { hits: [{ relPath, lineStart, lineEnd, score }], how, ms, unsearched } */
export async function searchMyData(query, { topK = 8 } = {}) {
  const t0 = performance.now();
  let lite;
  try {
    lite = getMyLite();
  } catch (e) {
    return { hits: [], how: 'none', ms: 0, unsearched: [{ reason: String(e?.message || e) }] };
  }
  if (!lite) return { hits: [], how: 'none', ms: 0, unsearched: [{ reason: 'personal workspace not set up' }] };
  try {
    const r = await lite.retrieve(String(query), { topK });
    const hits = [];
    for (const x of r.results || []) {
      const relPath = toMyRelPath(x.source) || toMyRelPath(x.metadata?.virtualPath);
      if (!relPath) continue;
      const lineStart = Number.isInteger(x.metadata?.lineNumber) ? x.metadata.lineNumber : null;
      const lineEnd = Number.isInteger(x.metadata?.lineEnd) ? x.metadata.lineEnd : lineStart;
      hits.push({ relPath, lineStart, lineEnd, score: typeof x.score === 'number' ? x.score : 0, method: x.method ?? x.metadata?.method ?? null });
    }
    const ms = Math.round(performance.now() - t0);
    logCall({ kind: 'autorag-lite', purpose: '내 자료 탐색', ms, ok: true, meta: { hits: hits.length, files: [...new Set(hits.map((h) => h.relPath.split('/').pop()))], unsearched: (r.unsearched || []).length } });
    return { hits, how: hits.length || !(r.unsearched || []).length ? 'autorag-lite' : 'none', ms, unsearched: r.unsearched || [] };
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    logCall({ kind: 'autorag-lite', purpose: '내 자료 탐색', ms, ok: false, error: e, meta: {} });
    return { hits: [], how: 'none', ms, unsearched: [{ reason: String(e?.message || e).slice(0, 200) }] };
  }
}

// ---------------------------------------------------------------- agent exploration

// Thinking for the agent's own model calls. qwen4-max thinks on every turn unless the request says
// enable_thinking:false, and the SDK only sends that field for a model marked reasoning with the "qwen"
// thinking format. Default: SDK defaults (fast "minimal", final "high"). REFUND_AGENT_THINK=off sends
// enable_thinking:false for the agent model — measured once on 2026-12-10 (gym request): the exploration did not
// finish within the 200 s limit, against 93–127 s with the defaults, so it is NOT the default.
// REFUND_AGENT_JEV_THINK=off does the same for the decision (jev) model (not measured).
const AGENT_THINK_OFF = process.env.REFUND_AGENT_THINK === 'off';
const JEV_THINK_OFF = process.env.REFUND_AGENT_JEV_THINK === 'off';

function modelFromRef(ref, { thinkOff = false } = {}) {
  return {
    id: ref.id,
    name: ref.name ?? ref.id,
    api: ref.api ?? 'openai-completions',
    provider: ref.provider,
    baseUrl: ref.baseUrl,
    reasoning: thinkOff ? true : ref.reasoning === true,
    ...(thinkOff ? { compat: { thinkingFormat: 'qwen' } } : {}),
    input: ref.input ?? ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: ref.contextWindow ?? 128000,
    maxTokens: ref.maxTokens ?? 16384,
  };
}

function createMyAgent() {
  if (!readMyConfigChecked()) throw new Error('personal workspace not set up (run node src/mydata.js --setup)');
  const config = resolveConfigReadOnly({ flags: { config: MY_CONFIG }, cwd: ROOT });
  if (!config.model?.baseUrl) throw new Error('AutoRAG config has no model endpoint');
  config.memoryPath = path.join(MY_WORKSPACE, 'agent-memory.json');
  const keyEnv = config.model.apiKeyEnv || 'DASHSCOPE_API_KEY';
  const apiKey = process.env[keyEnv];
  if (!apiKey) throw new Error(`${keyEnv} is not set`);
  const base = buildAgentOptions(config);
  const jevRef = config.jev?.sllm?.model ?? config.model;
  const agent = new AutoRAGAgent({
    ...base,
    model: modelFromRef(config.model, { thinkOff: AGENT_THINK_OFF }),
    ...(AGENT_THINK_OFF ? { thinking: { fast: 'off', final: 'off' } } : {}),
    apiKey,
    providerApiKeys: { [config.model.provider]: apiKey },
    jev: { ...base.jev, sllm: { model: modelFromRef(jevRef, { thinkOff: JEV_THINK_OFF }), apiKey: process.env[jevRef.apiKeyEnv || keyEnv] || apiKey } },
    permissionMode: 'readonly',
    // no SDK session transcripts or ranking logs of personal text; only agent-memory.json (search memory:
    // cited passages and evidence refs) stays, inside runs/my-workspace/
    persistPiSessions: false,
    rankingLog: false,
    webSearch: false,
    everything: false,
  });
  return { agent, modelId: config.model.id };
}

function exploreQuestion(request) {
  return [
    '아래 요청과 관련된 사용자 본인의 자료(계약서, 약관, 영수증·결제 내역, 업체와의 카카오톡 대화, 업체 메일)를 이 폴더에서 찾아 주세요. 관련 없는 파일(다른 업체, 다른 거래)은 빼 주세요.',
    `[요청]\n${String(request || '').trim().slice(0, 1000)}`,
    '[출력 형식]',
    '먼저 1~2문장으로 찾은 자료를 요약하고, 그 아래에 근거 줄마다 정확히 한 줄씩 다음 형식으로 적어 주세요(최대 14개). 다음 사실이 적힌 줄을 빠짐없이 고릅니다: 계약일(계약·결제·이체 날짜), 이용 기간 또는 예식일·출발일 같은 예정일, 결제 금액·총비용·계약금, 결제 방식, 소비자가 해지·취소를 통보한 날, 업체가 제시·청구한 금액과 그 사유.',
    '[찾은 자료] 파일: <폴더/파일명> | 원문: <그 파일의 한 줄 안에서 글자 그대로 옮긴 연속된 구절> | 내용: <금액·날짜·업체 주장 등 한 구절>',
    '- "원문"은 파일에 적힌 글자를 그대로 옮깁니다. 요약하거나 생략(…)하지 않습니다. 계산하거나 판단하지 않습니다. 한글로 씁니다.',
  ].join('\n\n');
}

const EXPLORE_RE = /파일\s*[:：]\s*(.+?)\s*\|\s*원문\s*[:：]\s*(.+?)\s*(?:\|\s*내용\s*[:：]\s*(.*))?$/;
const unwrap = (s) => String(s ?? '').trim().replace(/^["“'‘`「]+|["”'’`」]+$/g, '').replace(/\s*\[\d+\]\s*$/g, '').trim();

/** Find the quote in one file: the line comes from a string search (single line, normalized). */
export function locateInMyFile(relPath, quote) {
  const f = readMyFile(relPath);
  const q = normalizeText(quote);
  if (!f || q.length < 4) return null;
  for (let i = 0; i < f.lines.length; i++) if (normalizeText(f.lines[i]).includes(q)) return i + 1;
  return null;
}

/** Normalized lines that appear in two or more files of MY_DATA_DIR. */
export function sharedLines() {
  const seen = new Map();
  for (const f of listMyFiles()) {
    const doc = readMyFile(f.relPath);
    for (const t of new Set((doc?.lines || []).map(normalizeText).filter((x) => x.length >= 4))) seen.set(t, (seen.get(t) || 0) + 1);
  }
  return new Set([...seen].filter(([, n]) => n > 1).map(([t]) => t));
}
export const isCommonLine = (text, shared = new Set()) => /^\s*\[\s*예시\s*자료/.test(String(text ?? '')) || shared.has(normalizeText(text));

/** Source-check agent citations against MY_DATA_DIR. -> { files: [{ relPath, lines, quotes }], failedCount } */
export function checkMyCitations(citations) {
  const byFile = new Map();
  let failedCount = 0;
  const shared = sharedLines();
  for (const c of citations) {
    // the cited file must exist in MY_DATA_DIR: no search in other files
    const named = c.file ? toMyRelPath(c.file) : null;
    let found = null;
    if (named) {
      const line = locateInMyFile(named, c.quote);
      const f = line ? readMyFile(named) : null;
      // a header line common to several files ("[예시 자료: …]") never counts as a passing quote
      if (line && f && !isCommonLine(f.lines[line - 1], shared)) found = { rel: named, line };
    }
    if (!found) {
      failedCount++;
      continue;
    }
    const e = byFile.get(found.rel) || { relPath: found.rel, lines: [], quotes: [] };
    if (!e.lines.includes(found.line)) {
      e.lines.push(found.line);
      e.quotes.push(c.quote);
    }
    byFile.set(found.rel, e);
  }
  return { files: [...byFile.values()].map((e) => ({ ...e, lines: e.lines.sort((a, b) => a - b) })), failedCount };
}

let agentQueue = Promise.resolve();

/** AutoRAGAgent (readonly) explores the personal workspace. -> { answer, files, failedCount, ms, sources } */
export function exploreWithAgent({ request, timeoutMs = 200000, onProgress } = {}) {
  const run = agentQueue.then(async () => {
    const t0 = performance.now();
    let modelId = null;
    let agent = null;
    let timer = null;
    try {
      const made = createMyAgent();
      agent = made.agent;
      modelId = made.modelId;
      let response = null;
      let preliminary = null;
      const work = (async () => {
        for await (const ev of agent.searchDocumentsStream(exploreQuestion(request))) {
          if (ev.type === 'complete') response = ev.response;
          else if (ev.type === 'preliminary') preliminary = ev.response;
          else if (ev.type === 'progress' && ev.text?.trim()) onProgress?.({ type: 'progress', text: ev.text });
        }
        return response;
      })();
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          try {
            agent.abort();
          } catch {
            /* ignore */
          }
          reject(new Error(`AutoRAG agent timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      });
      let resp = await Promise.race([work, timeout]);
      const answers = [resp?.answer, preliminary?.answer].filter(Boolean);
      const citations = [];
      const rest = [];
      for (const ans of answers) {
        for (const raw of String(ans).split(/\r?\n/)) {
          const m = raw.replace(/^\s*(?:[-*>•]|\d+[.)])\s*/, '').match(EXPLORE_RE);
          if (m) citations.push({ file: unwrap(m[1]), quote: unwrap(m[2]), note: unwrap(m[3] || '') });
          else if (ans === answers[0]) rest.push(raw);
        }
        if (citations.length) break; // final answer first; preliminary only when the final has none
      }
      const sources = [];
      for (const r of [...(resp?.results || []), ...(preliminary?.results || [])]) {
        const rel = toMyRelPath(r.source);
        if (rel && !sources.includes(rel)) sources.push(rel);
      }
      const { files, failedCount } = checkMyCitations(citations);
      const ms = Math.round(performance.now() - t0);
      logCall({
        kind: 'autorag-agent', model: modelId, purpose: '내 자료 탐색', ms, ok: true,
        meta: { files: files.map((f) => f.relPath.split('/').pop()), citations: citations.length, passed: citations.length - failedCount, failed: failedCount, sources: sources.length },
      });
      return { answer: rest.join('\n').replace(/\s*\[\d+\]/g, '').trim(), files, failedCount, ms, sources, how: 'autorag-agent', sessionId: resp?.sessionId ?? preliminary?.sessionId ?? null };
    } catch (e) {
      logCall({ kind: 'autorag-agent', model: modelId, purpose: '내 자료 탐색', ms: performance.now() - t0, ok: false, error: e, meta: {} });
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
  agentQueue = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------- CLI

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const main = async () => {
    if (args[0] === '--setup') {
      console.log(JSON.stringify(await ensureMyWorkspace({ force: args.includes('--force') }), null, 2));
    } else if (args[0] === '--search') {
      const r = await searchMyData(args[1] || '', { topK: 8 });
      console.log(JSON.stringify({ how: r.how, ms: r.ms, unsearched: r.unsearched, hits: r.hits }, null, 2));
    } else if (args[0] === '--explore') {
      const r = await exploreWithAgent({ request: args[1] || '' });
      console.log(JSON.stringify({ ms: r.ms, failedCount: r.failedCount, files: r.files.map((f) => ({ relPath: f.relPath, lines: f.lines })), sources: r.sources }, null, 2));
    } else if (args[0] === '--list') {
      console.log(JSON.stringify(listMyFiles(), null, 2));
    } else {
      console.log('usage: node src/mydata.js --setup [--force] | --search "<query>" | --explore "<request>" | --list');
    }
  };
  main().then(() => process.exit(0), (e) => {
    console.error(`error: ${e?.message || e}`);
    process.exit(1);
  });
}
