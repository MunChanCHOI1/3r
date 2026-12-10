// AutoRAGAgent (readonly) cross-check. Slow (1-3 min): called from a button, never on the main path.
// The agent's line numbers are not trusted: every quoted passage is searched in the source file
// (corpus.findQuote) and only the ones found become cards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AutoRAGAgent, buildAgentOptions, resolveConfigReadOnly } from '@autorag/librarian';
import { logCall } from './calllog.js';
import { loadCorpus, getFile, findQuote, locateQuote, normalizeText } from './corpus.js';
import { autoragConfigPath, sourceToRelPath } from './retrieve.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CARD_TITLE = '함께 확인할 조항';
const AGENT_TIMEOUT_MS = Number(process.env.AGENT_TIMEOUT_MS || 300000);
const MAX_CARDS = 8;
const MIN_QUOTE_NORM = 10;

// ---------- agent construction ----------

function modelFromRef(ref) {
  // Same shape the autorag CLI builds for a configured endpoint (model with baseUrl in config).
  return {
    id: ref.id,
    name: ref.name ?? ref.id,
    api: ref.api ?? 'openai-completions',
    provider: ref.provider,
    baseUrl: ref.baseUrl,
    reasoning: ref.reasoning === true,
    input: ref.input ?? ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: ref.contextWindow ?? 128000,
    maxTokens: ref.maxTokens ?? 16384,
  };
}

function createAgent() {
  process.env.AUTORAG_CONFIG = autoragConfigPath();
  const config = resolveConfigReadOnly({ flags: {}, cwd: ROOT });
  if (!config.model?.baseUrl) throw new Error('AutoRAG config has no model endpoint (model.baseUrl)');
  // Agent memory and run logs go to the repository's runs/ folder, not to the read-only index folder.
  const memoryPath = process.env.AUTORAG_AGENT_MEMORY || path.join(ROOT, 'runs', 'autorag-memory.json');
  fs.mkdirSync(path.dirname(memoryPath), { recursive: true });
  config.memoryPath = memoryPath;

  const keyEnv = config.model.apiKeyEnv || 'DASHSCOPE_API_KEY';
  const apiKey = process.env[keyEnv];
  if (!apiKey) throw new Error(`${keyEnv} is not set`);
  const base = buildAgentOptions(config);
  const jevRef = config.jev?.sllm?.model ?? config.model;
  const jevKey = process.env[jevRef.apiKeyEnv || keyEnv] || apiKey;
  const agent = new AutoRAGAgent({
    ...base,
    model: modelFromRef(config.model),
    apiKey,
    providerApiKeys: { [config.model.provider]: apiKey },
    jev: { ...base.jev, sllm: { model: modelFromRef(jevRef), apiKey: jevKey } },
    permissionMode: 'readonly',
    webSearch: false,
    everything: false,
  });
  return { agent, modelId: config.model.id };
}

// One agent run at a time (the agent rejects concurrent searches; DashScope is also rate limited).
let queue = Promise.resolve();
function serialize(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function runAgent(question, purpose, onProgress) {
  const t0 = performance.now();
  let modelId = null;
  let agent = null;
  let timer = null;
  try {
    const made = createAgent();
    agent = made.agent;
    modelId = made.modelId;
    let response = null;
    let preliminary = null;
    const work = (async () => {
      for await (const ev of agent.searchDocumentsStream(question)) {
        if (ev.type === 'complete') response = ev.response;
        else if (ev.type === 'preliminary') {
          preliminary = ev.response;
          onProgress?.({ type: 'preliminary', text: ev.response?.answer || '' });
        }
        else if (ev.type === 'progress' && ev.text?.trim()) onProgress?.({ type: 'progress', text: ev.text });
      }
      return response;
    })();
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try {
          agent.abort();
        } catch {
          // ignore
        }
        reject(new Error(`AutoRAG agent timed out after ${AGENT_TIMEOUT_MS} ms`));
      }, AGENT_TIMEOUT_MS);
    });
    let resp = await Promise.race([work, timeout]);
    if (!resp) resp = preliminary;
    if (!resp) throw new Error('AutoRAG agent returned no final response');
    return { resp, preliminary, ms: Math.round(performance.now() - t0), modelId };
  } catch (e) {
    logCall({ kind: 'autorag-agent', model: modelId, purpose, ms: performance.now() - t0, ok: false, error: e, meta: { questionChars: question.length } });
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------- prompt ----------

function describeEdition(appliedEdition) {
  const corpus = loadCorpus();
  const head = (dir) => {
    for (const f of corpus.files.values()) if (f.relPath.startsWith(dir + '/') && f.tableId) return `${f.noticeNo}(시행 ${f.effectiveDate}, 폴더 ${dir}/)`;
    return dir;
  };
  const cur = head('gosi-2025-14');
  const prev = head('gosi-2024-32');
  const both = `적용 판 확인 필요: 계약일이 개정(2025-12-18) 전이라 현행판 ${cur}과 직전판 ${prev}의 같은 표를 둘 다 확인`;
  const a = appliedEdition;
  if (a == null || a === '') return `현행판 ${cur}`;
  if (typeof a === 'string') {
    if (a === 'current') return `현행판 ${cur}`;
    if (a === 'previous') return `직전판 ${prev}`;
    if (a === 'both' || a === 'needsCheck' || a === '적용 판 확인 필요') return both;
    return a;
  }
  if (typeof a === 'object') {
    if (a.needsCheck === true || a.label === '적용 판 확인 필요') return both;
    if (a.edition === 'previous') return `직전판 ${prev}`;
    if (a.edition === 'current') return `현행판 ${cur}`;
    if (a.noticeNo) return `${a.noticeNo}${a.effectiveDate ? `(시행 ${a.effectiveDate})` : ''}`;
    if (a.label) return String(a.label);
    return `현행판 ${cur}`;
  }
  return String(a);
}

const FORMAT_RULES = [
  '[출력 형식]',
  '먼저 2~3문장으로 요약하고, 그 아래에 조항마다 정확히 한 줄씩 다음 형식으로 적어 주세요(최대 6개).',
  `[${CARD_TITLE}] 파일: <폴더/파일명.txt> | 원문: <원문 한 줄 안에서 글자 그대로 옮긴 연속된 구절> | 확인할 점: <한 문장>`,
  '- "원문"은 파일에 적힌 글자를 그대로 옮깁니다. 요약, 말 바꾸기, 중간 생략(…)을 하지 않습니다. 원문에서 찾지 못한 내용은 적지 않습니다.',
  '- "파일"은 gosi-2025-14/, gosi-2024-32/, gosi-continuing/, law/ 중 하나의 폴더 이름을 포함한 파일명입니다.',
  '- 줄 번호는 적지 않아도 됩니다. 금액을 새로 계산하지 않습니다. "확인할 점"과 요약은 한글로만 씁니다(한자 표기 금지).',
  '- 누구에게 득이 되는 조항인지는 평가하지 않고, 확인할 내용만 적습니다. 법률 자문이 아닌 권고 기준 확인입니다.',
].join('\n');

const WHERE_TO_LOOK = [
  '[찾아볼 곳]',
  '1. 같은 업종 표의 주·비고([주]로 시작하는 줄, 행 끝의 * 비고)',
  '2. 상위 법령(law/ 폴더)의 단서·예외 규정',
  '3. 계속거래 고시(gosi-continuing/ 폴더)',
  '4. 직전판(gosi-2024-32/ 폴더)의 같은 표',
].join('\n');

function editionBlock(appliedEdition) {
  return `[적용 판] ${describeEdition(appliedEdition)}\n적용 판은 날짜 비교로 이미 정해진 값입니다. 어느 판이 적용되는지 따로 판단하지 말고 이 값을 그대로 따르세요.`;
}

function rowsBlock(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const lines = rows.slice(0, 8).map((r) => `- ${r.relPath}${r.line ? ` ${r.line}번째 줄` : ''}: ${String(r.text || '').slice(0, 220)}`);
  return `[이미 확인한 기준 행]\n${lines.join('\n')}`;
}

function crossCheckQuestion({ situation, appliedEdition, rows }) {
  return [
    `소비자분쟁해결기준(공정위 고시)과 관련 법령 원문에서, 아래 사건의 "${CARD_TITLE}"을 찾아 주세요. 이미 확인한 기준 행 말고, 그 행과 같이 읽어야 하는 다른 줄을 찾는 일입니다.`,
    `[사건]\n${String(situation || '').trim().slice(0, 1500)}`,
    editionBlock(appliedEdition),
    rowsBlock(rows),
    WHERE_TO_LOOK,
    FORMAT_RULES,
  ].filter(Boolean).join('\n\n');
}

function askQuestion({ question, appliedEdition, situation, rows }) {
  return [
    `소비자분쟁해결기준(공정위 고시)과 관련 법령 원문에서 다음 질문에 답할 근거를 찾아 주세요.`,
    `[질문]\n${String(question || '').trim().slice(0, 1000)}`,
    situation ? `[사건]\n${String(situation).trim().slice(0, 1500)}` : '',
    editionBlock(appliedEdition),
    rowsBlock(rows),
    WHERE_TO_LOOK,
    FORMAT_RULES,
  ].filter(Boolean).join('\n\n');
}

// ---------- citation parsing and source check ----------

function stripWrap(s) {
  let t = String(s ?? '').trim();
  t = t.replace(/\s*\[\d+\](?:\s*\[\d+\])*\s*$/g, '').trim(); // trailing [1] citation markers
  for (let i = 0; i < 3; i++) {
    const m = t.match(/^(?:["“”'‘’`「『<《]|\*\*)([\s\S]*?)(?:["“”'‘’`」』>》]|\*\*)$/);
    if (!m) break;
    t = m[1].trim();
  }
  return t;
}

const STRUCT_RE = /파일\s*[:：]\s*(.+?)\s*\|\s*원문\s*[:：]\s*(.+)\s*\|\s*확인할\s*점\s*[:：]\s*(.*)$/;

const hasStructured = (answer) => String(answer || '').split(/\r?\n/).some((l) => STRUCT_RE.test(l));

/** -> { citations: [{ file, quote, note, hintLine }], summary } */
export function parseAgentAnswer(answer) {
  const citations = [];
  const rest = [];
  for (const raw of String(answer || '').split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*>•]|\d+[.)])\s*/, '');
    const m = line.match(STRUCT_RE);
    if (m) {
      const file = stripWrap(m[1]).replace(/\s*\(?\d+\s*번째\s*줄\)?\s*$/, '').trim();
      const hint = m[1].match(/(\d+)\s*번째\s*줄/) || m[1].match(/[:#]L?(\d+)\s*$/);
      citations.push({ file, quote: stripWrap(m[2]), note: stripWrap(m[3].replace(/\s*\[\d+\]/g, '')), hintLine: hint ? Number(hint[1]) : null });
    } else {
      rest.push(raw);
    }
  }
  if (citations.length === 0) {
    // Fallback: quoted passages in a free-form answer ("…" and > blockquotes); the file is unknown.
    const text = String(answer || '');
    const seen = new Set();
    const push = (q) => {
      const quote = stripWrap(q);
      const key = normalizeText(quote);
      if (key.length >= MIN_QUOTE_NORM && !seen.has(key)) {
        seen.add(key);
        citations.push({ file: null, quote, note: '', hintLine: null });
      }
    };
    for (const m of text.matchAll(/["“]([^"“”\n]{12,})["”]/g)) push(m[1]);
    for (const m of text.matchAll(/^\s*>\s*(?:[*-]\s*)?(.{12,})$/gm)) push(m[1]);
  }
  const summary = rest.join('\n').replace(/\s*\[\d+\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { citations, summary };
}

function resolveFileCandidates(name) {
  if (!name) return [];
  const corpus = loadCorpus();
  let n = String(name).replace(/\\/g, '/').normalize('NFC').trim();
  n = n.replace(/\.md$/i, '').replace(/^.*refundshield-data\//, '').replace(/^(?:\.\/)?(?:files\/|data\/)+/, '');
  if (corpus.files.has(n)) return [n];
  const viaTail = sourceToRelPath(n);
  if (viaTail) return [viaTail];
  const base = n.split('/').pop().replace(/\.txt$/i, '');
  if (!base) return [];
  const out = [];
  for (const rel of corpus.files.keys()) {
    const b = rel.split('/').pop().replace(/\.txt$/i, '');
    if (b === base || b.includes(base) || base.includes(b)) out.push(rel);
  }
  return out;
}

const DATA_DIRS = ['gosi-2025-14', 'gosi-2024-32', 'gosi-continuing', 'law'];

/** Files a citation's file name stands for. A folder in the name pins the folder (so never the other edition). */
function namedFiles(name) {
  const cands = resolveFileCandidates(name);
  const n = String(name).replace(/\\/g, '/').normalize('NFC');
  const dir = DATA_DIRS.find((d) => n.includes(d + '/'));
  return dir ? cands.filter((rel) => rel.startsWith(dir + '/')) : cands;
}

function editionOrder(appliedEdition) {
  const prevFirst = appliedEdition === 'previous' || appliedEdition?.edition === 'previous';
  const rank = prevFirst ? { previous: 0, current: 1, continuing: 2, law: 3 } : { current: 0, previous: 1, continuing: 2, law: 3 };
  return (a, b) => (rank[getFile(a)?.edition] ?? 9) - (rank[getFile(b)?.edition] ?? 9);
}

function makeCard(relPath, line, quote, note) {
  const f = getFile(relPath);
  return {
    relPath,
    line,
    quote,
    noticeNo: f.noticeNo,
    effectiveDate: f.effectiveDate,
    edition: f.edition,
    note: note || '',
    // extras beyond the contract
    title: f.title,
    text: f.lines[line - 1],
  };
}

/** Source check: keep only quotes that are found in a corpus file; the line comes from the file, not the agent. */
export function checkCitations(citations, { appliedEdition, sources = [], rows = [] } = {}) {
  // A note repeated on several rows of a table is placed on the row the case already uses.
  const preferLines = new Map();
  for (const r of rows || []) {
    if (r?.relPath && Number.isInteger(r.line)) preferLines.set(r.relPath, [...(preferLines.get(r.relPath) || []), r.line]);
  }
  const corpus = loadCorpus();
  const order = editionOrder(appliedEdition);
  const all = [...corpus.files.keys()].sort(order);
  const cards = [];
  const seen = new Set();
  let failedCount = 0;
  for (const c of citations) {
    if (normalizeText(c.quote).length < MIN_QUOTE_NORM) {
      failedCount++;
      continue;
    }
    // A citation that names a file is verified only inside that file: no other file, no other edition.
    // Only a citation without a file name is searched across the corpus (the card carries the file found).
    const namesFile = !!(c.file && String(c.file).trim());
    const tiers = namesFile ? [namedFiles(c.file).sort(order)] : [sources, all];
    let found = null;
    const tried = new Set();
    for (const tier of tiers) {
      for (const rel of tier) {
        if (tried.has(rel)) continue;
        tried.add(rel);
        let line = null;
        for (const n of preferLines.get(rel) || []) {
          line = locateQuote(rel, c.quote, n, 0);
          if (line) break;
        }
        // the agent's line number is untrusted: stated line ±1 first, then the rest of the same file
        if (!line && c.hintLine) line = locateQuote(rel, c.quote, c.hintLine, 1);
        if (!line) line = findQuote(rel, c.quote);
        if (line) {
          found = { rel, line };
          break;
        }
      }
      if (found) break;
    }
    if (!found) {
      failedCount++;
      continue;
    }
    const key = `${found.rel}#${found.line}#${normalizeText(c.quote)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push(makeCard(found.rel, found.line, c.quote, c.note));
  }
  return { cards: cards.slice(0, MAX_CARDS), failedCount };
}

const NO_CHANGE_RE = /(수정|정정|변경|보완|추가|고칠|바꿀)[^.\n]{0,20}(없|불필요|필요\s*(?:가|는)?\s*없)|그대로\s*(유지|입니다|둡니다|확정)|(변동|이상|문제)\s*(이|은|는)?\s*없|no\s+(changes?|corrections?|revisions?)|nothing\s+to\s+(correct|revise|change|add)/i;
const RETRACT_RE = /제외|적용되지\s*않|해당하지\s*않|잘못|틀렸|틀린|오류가\s*있|삭제|철회|취소|정정합니다|수정합니다|바로잡/;

/** True when the final answer is empty or only a short "nothing to correct" verification note. */
export function isBlankOrNoChangeNote(answer) {
  const t = String(answer ?? '').replace(/\s*\[\d+\]/g, '').trim();
  if (!t) return true;
  if (hasStructured(t)) return false;
  return t.length <= 300 && NO_CHANGE_RE.test(t) && !RETRACT_RE.test(t);
}

/**
 * Which answer the cards come from. Two-phase search: when verification changes nothing, the final
 * answer can be empty or a short "nothing to revise" note; only then are the preliminary citations used.
 * A final answer with real content is used as it is, even with no citation lines (zero cards):
 * it may have withdrawn the preliminary citations.
 */
export function pickAnswer(resp, preliminary) {
  const finalIsBlank = isBlankOrNoChangeNote(resp?.answer);
  if (finalIsBlank && preliminary && preliminary !== resp) {
    const pre = parseAgentAnswer(preliminary.answer);
    if (pre.citations.length > 0) return { parsed: pre, usedPreliminary: true, finalIsBlank };
  }
  return { parsed: parseAgentAnswer(resp?.answer), usedPreliminary: false, finalIsBlank };
}

function finish(resp, preliminary, ms, modelId, purpose, appliedEdition, question, rows) {
  const sources = [];
  const allResults = [...(resp.results || []), ...(preliminary && preliminary !== resp ? preliminary.results || [] : [])];
  for (const r of allResults) {
    const rel = sourceToRelPath(r.source);
    if (rel && !sources.includes(rel)) sources.push(rel);
  }
  const picked = pickAnswer(resp, preliminary);
  const parsed = picked.parsed;
  const usedPreliminary = picked.usedPreliminary;
  let citations = parsed.citations;
  if (citations.length === 0 && picked.finalIsBlank) {
    // Last resort (only when the final answer says nothing of its own): the harness-measured evidence excerpts (index chunk text prefixed with the mirror path).
    for (const r of allResults) {
      const rel = sourceToRelPath(r.source);
      for (const ev of r.evidence || []) {
        const quote = String(ev.excerpt || '').replace(/^files\/\S+?\.md\s*/, '').split(/\n/)[0].slice(0, 200);
        if (quote) citations.push({ file: rel, quote, note: '', hintLine: Number.isInteger(ev.lineNumber) ? ev.lineNumber : null });
      }
    }
  }
  const { cards, failedCount } = checkCitations(citations, { appliedEdition, sources, rows });
  logCall({
    kind: 'autorag-agent', model: modelId, purpose, ms, ok: true,
    meta: {
      sessionId: resp.sessionId, questionChars: question.length, results: (resp.results || []).length, searched: resp.searched, usedPreliminary,
      citations: citations.length, passed: cards.length, failed: failedCount,
      diagnostics: (resp.diagnostics || []).filter((d) => d.severity !== 'info').map((d) => d.code),
    },
  });
  return {
    answer: parsed.summary, // model text with the citation lines removed; not source-checked
    cards,
    failedCount,
    ms,
    // extras beyond the contract
    cardTitle: CARD_TITLE,
    sessionId: resp.sessionId,
    citationCount: citations.length,
  };
}

/** Cross-check cards for a finished case. `appliedEdition` is decided by code and is put into the question. */
export function agentCrossCheck({ situation, appliedEdition, rows, onProgress } = {}) {
  return serialize(async () => {
    const question = crossCheckQuestion({ situation, appliedEdition, rows });
    const { resp, preliminary, ms, modelId } = await runAgent(question, 'cross-check', onProgress);
    return finish(resp, preliminary, ms, modelId, 'cross-check', appliedEdition, question, rows);
  });
}

/** Free follow-up question on the same corpus. `situation` and `rows` are optional context. */
export function agentAsk({ question, appliedEdition, situation, rows, onProgress } = {}) {
  return serialize(async () => {
    const q = askQuestion({ question, appliedEdition, situation, rows });
    const { resp, preliminary, ms, modelId } = await runAgent(q, 'ask', onProgress);
    return finish(resp, preliminary, ms, modelId, 'ask', appliedEdition, q, rows);
  });
}
