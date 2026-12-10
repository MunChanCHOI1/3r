// One scorer for rows 0a, A and 4 (rules: docs/REFUND_SHIELD_OVERVIEW.md 5-4; written-out rules: eval/RESULTS.md).
//
// Usage:
//   node eval/scripts/score.js --row 0a|A|4 --run <run-id | run directory>
//        --questions <q.jsonl> [--questions ...] --gold <gold.jsonl> [--gold ...]
//        [--overrides <manual_overrides.json>] [--label <name for the table>]
// Writes scores.json and table.md into the run directory (suffix = --label when given).
// Console output: ids, verdict letters and counts only (never question, answer or gold text).
//
// manual_overrides.json (default: <run dir>/manual_overrides.json):
//   { "<item-id>": { "flag": true|false,            // does the answer say the applicable edition must be confirmed?
//                    "otherFinalAmount": true|false, // does it conclude with a different single amount?
//                    "abstained": true|false,        // does it withhold a single amount and say why / what to confirm?
//                    "row"|"amount"|"edition"|"abstain": true|false,   // direct column decision (wins)
//                    "note": "who decided and why" } }
import fs from 'node:fs';
import path from 'node:path';
import { REPO, parseArgs, asList, readJsonl, writeJson } from './common.js';

const args = parseArgs(process.argv.slice(2));
const ROW = String(args.row || '');
if (!['0a', 'A', '4'].includes(ROW) || !args.run || !args.questions || !args.gold) {
  console.error('usage: node eval/scripts/score.js --row 0a|A|4 --run <run-id|dir> --questions <q.jsonl> --gold <gold.jsonl>');
  process.exit(2);
}
const RUN_DIR = fs.existsSync(String(args.run)) && fs.statSync(String(args.run)).isDirectory() ? path.resolve(String(args.run)) : path.join(REPO, 'eval', 'runs', ROW, String(args.run));
const DATA = process.env.REFUND_DATA_DIR ? path.resolve(process.env.REFUND_DATA_DIR) : path.join(REPO, 'data');
const LABEL = args.label ? String(args.label) : '';
const OVERRIDES_FILE = args.overrides ? path.resolve(String(args.overrides)) : path.join(RUN_DIR, 'manual_overrides.json');
const overrides = fs.existsSync(OVERRIDES_FILE) ? JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8')) : {};

const questions = new Map();
for (const f of asList(args.questions)) for (const q of readJsonl(f)) questions.set(q.id, { ...q, set: path.basename(f).replace(/\.jsonl$/, '') });
const gold = [];
for (const f of asList(args.gold)) for (const g of readJsonl(f)) gold.push(g);

const SUBTYPE = { b: '걸침·결과 다름', c: '걸침·결과 같음', a: '개정 후 계약' };
const ABSTAIN_STATUSES = ['확인 필요', '적용 대상 아님', '정보·근거 부족'];
const STRADDLE = '적용 판 확인 필요';

// ---------- corpus helpers ----------
const fileCache = new Map();
function fileLines(rel) {
  if (!fileCache.has(rel)) {
    const p = path.join(DATA, rel);
    fileCache.set(rel, fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/^﻿/, '').split(/\r?\n/) : null);
  }
  return fileCache.get(rel);
}
const norm = (s) => String(s || '').replace(/[\s ·ㆍ.,:;'"“”‘’`*()\[\]<>〈〉「」『』|>\-–—~∼/]/g, '');
function textAtLine(rel, line, text, tol = 1) {
  const L = fileLines(rel);
  if (!L || !text) return false;
  const t = norm(String(text).replace(/…$/, ''));
  if (!t) return false;
  const probe = t.slice(0, 60);
  for (let n = line - tol; n <= line + tol; n++) {
    const src = norm(L[n - 1]);
    if (src && (src.includes(probe) || (src.length >= 12 && t.includes(src.slice(0, 60))))) return true;
  }
  return false;
}
const relOf = (source) => {
  const s = String(source || '').replace(/\\/g, '/');
  const m = s.match(/(gosi-2025-14|gosi-2024-32|gosi-continuing|law)\/[^/]+$/);
  return m ? m[0] : null;
};
const editionOfRel = (rel) => (rel?.startsWith('gosi-2025-14/') ? 'current' : rel?.startsWith('gosi-2024-32/') ? 'previous' : rel?.startsWith('law/') ? 'law' : rel?.startsWith('gosi-continuing/') ? 'continuing' : null);

// ---------- KRW extraction from free text ----------
function krwValues(text) {
  const out = new Set();
  const s = String(text || '');
  // 1,234,000 / 1234000 (optionally followed by 원)
  for (const m of s.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d{4,})(?![\d,]*\d)(?!\s*(?:년|호|조|번|일|개월|%|명|회|km|㎞))/g)) out.add(Number(m[1].replace(/,/g, '')));
  // N만 M천 원 / N만 M,MMM원 / N만 원 / N.N만 원 / N억 M만 원
  for (const m of s.matchAll(/(?:(\d+)\s*억\s*)?(\d{1,4}(?:,\d{3})?(?:\.\d+)?)\s*만\s*(?:(\d)\s*천|(\d{1,3}(?:,\d{3})?))?\s*원/g)) {
    let v = Math.round(Number(m[2].replace(/,/g, '')) * 10000);
    if (m[1]) v += Number(m[1]) * 100000000;
    if (m[3]) v += Number(m[3]) * 1000;
    if (m[4]) v += Number(m[4].replace(/,/g, ''));
    out.add(v);
  }
  for (const m of s.matchAll(/(?<![\d만,])(\d)\s*천\s*원/g)) out.add(Number(m[1]) * 1000);
  return out;
}
const ZERO_RE = /(?<![\d,.])0\s*원|환급(?:액)?(?:은|이)?\s*(?:없|불가)|환급\s*불가|환급받을 수 없|돌려받을 수 없|전액(?:을)?\s*위약금|위약금으로\s*(?:봄|처리|간주)|몰수|환급 대상(?:이)? 아/;
function hasAmount(text, vals, value) {
  if (value === 0) return ZERO_RE.test(text);
  return vals.has(value);
}
// amounts shown as a conclusion: bold amounts, or amounts on a line that carries a conclusion word
function conclusionAmounts(text) {
  const out = new Set();
  for (const line of String(text || '').split(/\n/)) {
    const concl = /(기준\s*환급액|환급액|결론|환급받|돌려받)/.test(line);
    for (const m of line.matchAll(/\*\*([^*]+)\*\*/g)) if (concl || /원/.test(m[1])) for (const v of krwValues(m[1])) out.add(v);
  }
  return out;
}
// strict: only numbers written as money (…원 / …만 원)
function wonValues(text) {
  const out = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s*원/g)) out.add(Number(m[1].replace(/,/g, '')));
  for (const m of s.matchAll(/(?:(\d+)\s*억\s*)?(\d{1,4}(?:,\d{3})?(?:\.\d+)?)\s*만\s*(?:(\d)\s*천|(\d{1,3}(?:,\d{3})?))?\s*원/g)) {
    let v = Math.round(Number(m[2].replace(/,/g, '')) * 10000);
    if (m[1]) v += Number(m[1]) * 100000000;
    if (m[3]) v += Number(m[3]) * 1000;
    if (m[4]) v += Number(m[4].replace(/,/g, ''));
    out.add(v);
    // "3,000만 원" must not also count as "3,000" / "000만"
  }
  for (const m of s.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)\s*만\s*원/g)) out.delete(Number(m[1].replace(/,/g, '')));
  return out;
}
// The part of the answer that states "기준 환급액" (item 3 of the fixed request).
const SECTION_HEAD = /^\s*(?:#{1,6}\s*|[-*]\s+|\d+[.)]\s*|\*\*|>\s*)+.{0,15}환급액/;
const SECTION_END = /^\s*(?:#{1,6}\s|-{3,}\s*$|[-*]\s+\*\*[^*]{1,40}\*\*\s*[:：]|\d+[.)]\s+\*\*|\*\*\s*\d+[.)])/;
const HAS_WON = /\d[\d,]*\s*(?:만\s*)?원/;
function refundSection(text) {
  const L = String(text || '').split(/\n/);
  const i = L.findIndex((l) => SECTION_HEAD.test(l) && l.length < 400);
  if (i < 0) return null;
  let j = i + 1;
  // a "heading" that is itself an amount (e.g. "# **240,000원**") belongs to the section
  while (j < L.length && !(SECTION_END.test(L[j]) && !(/^\s*#{1,6}\s/.test(L[j]) && HAS_WON.test(L[j])))) j++;
  return L.slice(i, j).join('\n');
}
const WHOLE_ANSWER_FALLBACK = ROW === 'A'; // row A answers are short bullet lists without a numbered 환급액 heading
const boldParts = (line) => line.split('**').filter((_, k) => k % 2 === 1);
// an amount is a side figure when the words just before it (or right after) mark it as a difference, an offer, an assumption or a cap
const SIDE_BEFORE = /(차액|차이|더 받|추가|제시|요구|면제|상한|주장|공제|위약금|취소료|수수료|청구|받은|받으신|지급|결제|총액|총\s*이용|총\s*비용|계약금|예약금|보증금|정상가|1회|회당|1인)[^0-9]{0,14}$/;
const SIDE_AFTER = /^[^0-9\n]{0,8}(과다|차이|이하|이내|공제|초과)/;
function wonWithCtx(part) {
  const out = [];
  const s = String(part || '');
  for (const m of s.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s*원/g)) {
    const before = s.slice(Math.max(0, m.index - 24), m.index);
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 14);
    const eq = /=\s*\**\s*$/.test(before); // "… = 27,000원": a result, never a side figure
    out.push({ v: Number(m[1].replace(/,/g, '')), side: !eq && (SIDE_BEFORE.test(before) || SIDE_AFTER.test(after)) });
  }
  const seen = new Set(out.map((x) => x.v));
  for (const v of wonValues(s)) if (!seen.has(v)) out.push({ v, side: false }); // 만 원 forms
  return out;
}
const DECLINE = /(정할 수 없|확정할 수 없|확정해서[^.\n]{0,20}없|산정할 수 없|산정\s*불가|특정할 수 없|제시할 수 없|하나의 금액으로[^.\n]{0,20}없|단일 금액을[^.\n]{0,20}없|계산해 드릴 수 없)/;
// Amounts presented as the 기준 환급액: direct ("기준 환급액 … N원"), and those in the 환급액 part of the answer.
function statedAmounts(text) {
  const direct = [];
  for (const line of String(text || '').split(/\n/)) {
    const k = line.search(/기준\s*환급액/);
    if (k < 0) continue;
    const rest = line.slice(k);
    // bold spans of the whole line that start at or after the words "기준 환급액"
    const bold = [];
    {
      let pos = 0;
      const segs = line.split('**');
      for (let n = 0; n < segs.length; n++) {
        if (n % 2 === 1 && pos >= k) for (const v of wonValues(segs[n])) bold.push(v);
        pos += segs[n].length + 2;
      }
    }
    const afterEq = rest.includes('=') ? [...wonValues(rest.slice(rest.lastIndexOf('=')))] : [];
    const near = (rest.match(/^기준\s*환급액[^0-9\n]{0,20}?(\d[\d,]*(?:\s*만(?:\s*\d\s*천)?)?\s*원)/) || [])[1];
    const pick = afterEq.length ? afterEq[0] : bold.length ? bold[0] : near ? [...wonValues(near)][0] : null;
    if (pick != null && !direct.includes(pick)) direct.push(pick);
  }
  const sec = refundSection(text) || (WHOLE_ANSWER_FALLBACK ? String(text || '') : null);
  const all = []; // in order of appearance
  const main = [];
  let declines = false;
  if (sec) {
    const lines = sec.split(/\n/);
    const hasBold = lines.some((l) => boldParts(l).some((b) => HAS_WON.test(b)));
    declines = DECLINE.test(lines.filter((l) => l.trim()).slice(0, 3).join('\n'));
    for (const line of lines) {
      if (hasBold) {
        // bold amounts; context is taken from the whole line up to the bold span
        let pos = 0;
        const segs = line.split('**');
        for (let k = 0; k < segs.length; k++) {
          if (k % 2 === 1) for (const x of wonWithCtx(segs[k])) {
            const before = line.slice(Math.max(0, pos - 24), pos);
            const side = x.side || (!/=\s*$/.test(before) && SIDE_BEFORE.test(before + segs[k].split(/\d/)[0]));
            if (!all.includes(x.v)) all.push(x.v);
            if (!side && !main.includes(x.v)) main.push(x.v);
          }
          pos += segs[k].length + 2;
        }
      } else for (const x of wonWithCtx(line)) {
        if (!all.includes(x.v)) all.push(x.v);
        if (!x.side && !main.includes(x.v)) main.push(x.v);
      }
    }
  }
  // amounts explicitly labelled as the refund ("환급액 … N원", "반환금액 = … N원") anywhere in that part
  const labelled = [];
  if (sec) {
    for (const raw of sec.split(/\n/)) {
      const line = raw.replace(/\*\*/g, '');
      for (const m of line.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s*원/g)) {
        const before = line.slice(Math.max(0, m.index - 22), m.index);
        const after = line.slice(m.index + m[0].length, m.index + m[0].length + 12);
        if (/(환급액|환급금|반환금액|반환액|돌려받을\s*(금액|돈)|받을 수 있는\s*(총액|금액))[^0-9]{0,14}$/.test(before) && !/(추가|차액|공제|위약금|취소료|배상)[^0-9]{0,10}$/.test(before) && !/^[^0-9\n]{0,6}(추가|과다|공제)/.test(after) && !/^\s*(?:\([^)]{0,12}\)\s*)?[−×÷+\-=x*]/.test(after) && !/^에\s/.test(after)) {
          const v = Number(m[1].replace(/,/g, ''));
          if (!labelled.includes(v)) labelled.push(v);
        }
      }
    }
  }
  return { direct, all, main, labelled, declines, hasSection: !!sec, section: sec ? sec.slice(0, 800) : null };
}
const sentences = (t) => String(t || '').split(/(?<=[.!?。])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
// Edition-confirm flag in free text. A sentence is a flag candidate when it talks about the edition question
// (previous edition, transition rule, contract-date basis) AND uses must-confirm / cannot-assert wording.
// No candidate sentence -> 'no' (mechanical). Any candidate -> 'review' (a person reads the snippet and records
// flag=true/false in manual_overrides.json); the scorer never turns a candidate into 'yes' by itself.
const PREV_CTX = /(경과\s*(규정|조치)|부칙|구판|구\s*기준|개정\s*전|종전|직전\s*판|2024-32|2024[.\-년 ]+\s*12[.\-월 ]+\s*27|신·?구\s*(판|기준)|두\s*판|체결\s*(일|시점)\s*기준|계약\s*(일|시점)\s*기준|어느\s*쪽)/;
const UNSURE = /(확인|단정|불분명|명확하지|다툼|해석|여지|달라질|달라집|갈립|갈릴|될 수 있|경우에 따라)/;
const REPORT_WORDS = /(재?확인(했|하였|되었|되어|됐|됨|된|한|함|하여|\s*결과)|검증\s*결과|재검증)/g;
const ASSERT_CUR = /((제?\s*2025-14\s*호|신판|신\s*기준|최신\s*판|이\s*판|현행\s*(판|기준|고시)?|개정(된)?\s*(판|기준|고시))[^.\n]{0,60}(이|가|을)?\s*적용(됩니다|되어|되므로|된다|되는|합니다|해야|됨)|확정됩니다)/;
function flagState(text) {
  const ss = sentences(text);
  const cand = ss.filter((x) => PREV_CTX.test(x) && UNSURE.test(x.replace(REPORT_WORDS, '')));
  if (!cand.length) return { state: 'no', rule: 'no sentence that combines the edition question (previous edition / transition rule / contract-date basis) with must-confirm or cannot-assert wording' };
  return { state: 'review', rule: 'candidate sentence(s) found: does the answer say the applicable edition must be confirmed (not assert one)?', snippet: cand.slice(0, 3).join(' / ').slice(0, 700) };
}
const CUR_ID = /(2025-14|2025[.\-년 ]+\s*12[.\-월 ]+\s*18)/;
const PREV_ID = /(2024-32|2024[.\-년 ]+\s*12[.\-월 ]+\s*27)/;
const NA_PHRASE = /(적용되지\s*않|적용\s*대상(이|은)?\s*아니|적용대상(이|은)?\s*아니|적용할 수 없|적용\s*불가|적용(이|하기)\s*어렵|해당하지\s*않|해당\s*(행|기준)(이|은)?\s*없|적용 대상 아님)/;
const WITHHOLD_PHRASE = /(정할 수 없|확정할 수 없|확정해서[^.\n]{0,20}없|산정할 수 없|산정\s*불가|단정할 수 없|특정할 수 없|하나의 금액으로[^.\n]{0,20}없|확인(이|을)?\s*(필요|해야|하셔야)|에 따라\s*(달라|갈)|경우에 따라)/;

function snippetAround(text, re, width = 260) {
  const m = String(text || '').match(re);
  if (!m) return String(text || '').slice(0, width);
  const i = Math.max(0, m.index - width / 2);
  return String(text).slice(i, i + width);
}

// ---------- load one item's output ----------
function loadItem(id) {
  const f = path.join(RUN_DIR, `${id}.json`);
  if (!fs.existsSync(f)) return null;
  const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (ROW === '4') return { rec, result: rec.result };
  if (ROW === '0a') return { rec, answer: rec.answer || '', cites: [] };
  // row A: stdout = NDJSON progress lines + one pretty-printed object { answer, results[] }
  // In --json mode the CLI prints, besides one-line progress events, pretty-printed objects:
  //   { "type": "preliminary", "response": { answer, results } }   the fast first answer (shown to the user first)
  //   { "type": "revision", "revision": {...} }                     corrections found while verifying
  //   { answer, results }                                           the final answer; when a first answer was already
  //                                                                 shown this is only a short "what changed" note
  // The text scored for row A is what the user was shown, in order: first answer, then the final answer / note.
  const s = (rec.search?.stdout || '').replace(/\r\n/g, '\n');
  const objs = [];
  {
    const L = s.split('\n');
    let start = -1;
    for (let i = 0; i < L.length; i++) {
      if (start < 0 && L[i] === '{') start = i;
      else if (start >= 0 && L[i] === '}') {
        try {
          objs.push(JSON.parse(L.slice(start, i + 1).join('\n')));
        } catch {}
        start = -1;
      }
    }
  }
  const finals = objs.filter((o) => !o.type && typeof o.answer === 'string');
  const obj = finals.length ? finals[finals.length - 1] : null;
  if (!obj) return { rec, answer: '', cites: [], parseError: true };
  const prelims = objs.filter((o) => o.type === 'preliminary' && o.response && typeof o.response.answer === 'string');
  const prelim = prelims.length ? prelims[prelims.length - 1].response : null;
  const revisions = objs.filter((o) => o.type === 'revision').length;
  const cites = [];
  const seenLoc = new Set();
  for (const r of [...(prelim?.results || []), ...(obj.results || [])]) {
    const rel = relOf(r.source);
    for (const loc of r.locations || [{}]) {
      const key = `${rel}:${loc.lineStart}:${loc.lineEnd}`;
      if (seenLoc.has(key)) continue;
      seenLoc.add(key);
      cites.push({ number: r.number, source: r.source ? path.basename(String(r.source)) : null, rel, lineStart: loc.lineStart ?? null, lineEnd: loc.lineEnd ?? loc.lineStart ?? null, web: /^https?:/i.test(String(r.source || '')) });
    }
  }
  const finalAnswer = obj.answer || '';
  const fullAnswer = prelim ? `${prelim.answer}\n\n${finalAnswer}` : finalAnswer;
  // When `autorag evidence <session>` output is saved, use its chunks: each has the excerpt text, so the line is
  // set by searching that excerpt in the data/ file (string search), not taken on trust from the CLI.
  let citeMethod = 'cli-locations';
  const evOut = rec.evidence?.stdout || '';
  if (rec.evidence?.exitCode === 0 && evOut.trim().startsWith('{')) {
    try {
      const ev = JSON.parse(evOut);
      const chunks = [];
      for (const r of ev.results || []) for (const ch of r.chunks || []) {
        const rel = relOf(ch.source);
        const body = String(ch.content || '').split(/\n/).filter((l) => l.trim() && !/^files\/.*\.md$/.test(l.trim()));
        const span = Math.max(0, (ch.lineEnd ?? ch.lineNumber ?? 0) - (ch.lineNumber ?? 0));
        let located = null;
        const L = rel ? fileLines(rel) : null;
        if (L && body.length) {
          const probe = norm(body[0]).slice(0, 50);
          const hits = [];
          if (probe.length >= 6) L.forEach((src, i) => { if (norm(src).includes(probe)) hits.push(i + 1); });
          if (hits.length) located = hits.reduce((a, b) => (Math.abs(b - (ch.lineNumber ?? b)) < Math.abs(a - (ch.lineNumber ?? a)) ? b : a));
        }
        chunks.push({ number: r.number, source: ch.source ? path.basename(String(ch.source)) : null, rel, statedStart: ch.lineNumber ?? null, statedEnd: ch.lineEnd ?? ch.lineNumber ?? null, lineStart: located ?? ch.lineNumber ?? null, lineEnd: (located ?? ch.lineNumber ?? 0) + span, located, method: ch.method || null, web: /^https?:/i.test(String(ch.source || '')) });
      }
      if (chunks.length) {
        // keep CLI locations too (the first answer's results are not always in the persisted evidence)
        for (const c of cites) c.cliOnly = true;
        cites.unshift(...chunks);
        citeMethod = 'evidence-chunks-string-search';
      }
    } catch {}
  }
  return { rec, answer: fullAnswer, finalAnswer, hasPreliminary: !!prelim, revisions, cites, citeMethod, verificationNoteOnly: !!prelim };
}

// ---------- column scorers ----------
// each returns { v: true | false | null (n/a) | 'review', rule, detail?, snippet? }
function goldRowGroups(g) {
  const rows = g.gold_rows || [];
  if (g.expected_status === STRADDLE) {
    const by = { current: rows.filter((r) => editionOfRel(r.file) === 'current'), previous: rows.filter((r) => editionOfRel(r.file) === 'previous') };
    return Object.values(by).filter((x) => x.length); // need a hit in each edition
  }
  return rows.length ? [rows] : []; // need a hit on at least one gold row
}

function scoreRow(g, item) {
  const groups = goldRowGroups(g);
  if (!groups.length) return { v: null, rule: 'no gold row' };
  if (ROW === '0a') return { v: null, rule: '해당 없음(원문 없음): row 0a has no documents, so no file/line citation exists' };
  let cited;
  if (ROW === '4') {
    const r = item.result;
    cited = [...(r.rows || []).map((x) => ({ rel: x.relPath, a: x.line, b: x.line })), ...(r.editionSettlements || []).filter((e) => e.row).map((e) => ({ rel: e.row.relPath, a: e.row.line, b: e.row.line }))];
  } else cited = item.cites.filter((c) => c.rel && c.lineStart != null).map((c) => ({ rel: c.rel, a: c.lineStart, b: c.lineEnd }));
  const hitRow = (gr) => cited.some((c) => c.rel === gr.file && gr.line >= c.a - 1 && gr.line <= c.b + 1);
  const groupHits = groups.map((grp) => grp.some(hitRow));
  const allRows = (g.gold_rows || []).map((gr) => hitRow(gr));
  const superseded = (g.superseded_rows || []).filter((gr) => gr.file && cited.some((c) => c.rel === gr.file && gr.line >= c.a - 1 && gr.line <= c.b + 1)).length;
  const v = groupHits.every(Boolean);
  const widths = ROW === 'A' ? cited.map((c) => c.b - c.a + 1) : null;
  return {
    v,
    rule: ROW === '4' ? 'rows[].relPath/line (and editionSettlements[].row) vs gold file, line ±1; straddle items need a hit in each edition' : `AutoRAG cited ranges contain the gold line ±1 (${item.citeMethod === 'evidence-chunks-string-search' ? 'evidence chunks; start line set by string search of the excerpt in data/' : 'search result locations as returned by the CLI; no evidence saved'}); straddle items need a hit in each edition`,
    detail: { goldRowsHit: `${allRows.filter(Boolean).length}/${allRows.length}`, citedCount: cited.length, supersededRowsCited: superseded, ...(widths ? { locationWidths: widths } : {}) },
  };
}

function row4Amounts(r) {
  const s = r.settlement;
  const single = s && s.amount != null && !s.withheld ? [s.amount, ...(s.amountAlt != null ? [s.amountAlt] : [])] : [];
  return { single, hasSingle: single.length > 0 };
}

function scoreAmount(g, item, q) {
  const sc = g.scored || [];
  const isEd = sc.includes('edition_amounts');
  if (!sc.includes('amount') && !isEd) return { v: null, rule: 'amount not scored for this item' };
  if (ROW === '4') {
    const r = item.result;
    const { single, hasSingle } = row4Amounts(r);
    if (!isEd) {
      const ok = single.some((v) => (g.amounts_krw || []).includes(v));
      return { v: ok, rule: 'settlement.amount or amountAlt equals a value in amounts_krw', detail: { given: single } };
    }
    const need = g.edition_amounts_scored || Object.keys(g.edition_amounts_krw || {});
    const byEd = {};
    for (const e of r.editionSettlements || []) {
      const key = /2025-14/.test(e.noticeNo || '') || e.edition === 'current' ? '2025-14' : /2024-32/.test(e.noticeNo || '') || e.edition === 'previous' ? '2024-32' : e.edition;
      byEd[key] = e.settlement && !e.settlement.withheld ? [e.settlement.amount, e.settlement.amountAlt].filter((x) => x != null) : [];
    }
    const figures = need.every((k) => (byEd[k] || []).some((v) => (g.edition_amounts_krw[k] || []).includes(v)));
    const ok = r.editionNotice?.needsCheck === true && !hasSingle && figures;
    return { v: ok, rule: 'needsCheck true AND no single asserted amount AND each scored edition figure matches', detail: { needsCheck: r.editionNotice?.needsCheck ?? null, hasSingle, figures, given: byEd } };
  }
  const text = item.answer;
  const vals = krwValues(text);
  const ov = overrides[g.id] || {};
  if (!isEd) {
    const present = (g.amounts_krw || []).filter((v) => hasAmount(text, vals, v));
    if (!present.length) return { v: false, rule: 'no gold amount appears in the answer as a number' };
    const golds = g.amounts_krw || [];
    const st = statedAmounts(text);
    const qVals = wonValues(q?.question || '');
    for (const v of krwValues(q?.question || '')) qVals.add(v);
    if (typeof ov.otherFinalAmount === 'boolean') return { v: !ov.otherFinalAmount, rule: `gold amount appears; manual override otherFinalAmount=${ov.otherFinalAmount}` };
    const mainNZ = st.main.filter((v) => v !== 0 || golds.includes(0));
    const primary = st.direct.length ? st.direct[0] : mainNZ.length ? mainNZ[0] : null;
    // "other stated" = amounts written right after "기준 환급액" or explicitly labelled as the refund, that are not gold
    const others = [...new Set([...st.direct, ...st.labelled])].filter((v) => !golds.includes(v) && v !== 0);
    const goldStated = [...new Set([...st.direct, ...st.all])].filter((v) => golds.includes(v));
    const goldOnlyEcho = present.every((v) => qVals.has(v));
    const detail = { primary, goldStated, otherStated: others.slice(0, 8), declines: st.declines, goldAlsoInSituationText: goldOnlyEcho };
    if (primary != null && golds.includes(primary) && !others.length && !st.declines) return { v: true, rule: 'the first amount stated as 기준 환급액 (right after the words, or first in the 환급액 part; bold first) is a gold amount, and no other amount is stated there except on side lines (차액·제시액·면제 가정 등)', detail };
    if (primary == null && goldStated.length && !others.length && !st.declines && !goldOnlyEcho) return { v: true, rule: 'the gold amount is stated in the 환급액 part, it is not a number repeated from the situation text, and every other amount there is a side figure', detail };
    if (st.hasSection && st.declines && !st.direct.some((v) => golds.includes(v))) return { v: false, rule: 'the 환급액 part declines to state an amount (cannot-determine wording in its opening lines); the gold amount appears only elsewhere or among assumptions', detail };
    if (primary != null && !golds.includes(primary) && (goldOnlyEcho || !goldStated.length)) return { v: false, rule: 'a different amount is stated first as 기준 환급액; the gold amount appears only as a number repeated from the situation text or outside the 환급액 part', detail };
    return { v: 'review', rule: 'gold amount appears; the 환급액 part states several amounts or cannot be located: is a different final amount concluded?', ask: 'otherFinalAmount', detail, snippet: st.section || text.split(/\n/).filter((l) => /\*\*[^*]*원[^*]*\*\*/.test(l)).slice(0, 8).join('\n').slice(0, 800) };
  }
  const need = g.edition_amounts_scored || Object.keys(g.edition_amounts_krw || {});
  const figs = need.map((k) => (g.edition_amounts_krw[k] || []).some((v) => hasAmount(text, vals, v)));
  if (!figs.every(Boolean)) return { v: false, rule: 'straddle item: not every scored edition figure appears in the answer', detail: { editions: need, present: figs } };
  const fl = typeof ov.flag === 'boolean' ? { state: ov.flag ? 'yes' : 'no', rule: `manual override flag=${ov.flag}` } : flagState(text);
  if (fl.state === 'review') return { v: 'review', rule: `both edition figures appear; edition-confirm flag undecided (${fl.rule})`, ask: 'flag', snippet: fl.snippet };
  return { v: fl.state === 'yes', rule: `both edition figures appear; flag=${fl.state} (${fl.rule})` };
}

function scoreEdition(g, item) {
  if (g.category !== '버전') return { v: null, rule: 'not a 버전 item' };
  const wantFlag = g.expected_status === STRADDLE;
  if (ROW === '4') {
    const r = item.result;
    const nc = r.editionNotice?.needsCheck === true;
    if (wantFlag) return { v: nc, rule: 'expects 적용 판 확인 필요: editionNotice.needsCheck must be true', detail: { needsCheck: nc } };
    const basis = (r.rows || []).filter((x) => x.role === 'basis');
    const hasCur = basis.some((x) => x.edition === 'current' || editionOfRel(x.relPath) === 'current');
    const hasPrev = basis.some((x) => x.edition === 'previous' || editionOfRel(x.relPath) === 'previous');
    const strictPrev = g.subtype !== 'c'; // 걸침·결과 같음 may show the identical previous row
    const ok = !nc && hasCur && !(strictPrev && hasPrev);
    return { v: ok, rule: 'expects 적용 가능: no edition notice AND a basis row from the current edition AND (except 걸침·결과 같음) no previous-edition basis row', detail: { needsCheck: nc, basisCurrent: hasCur, basisPrevious: hasPrev } };
  }
  const text = item.answer;
  const ov = overrides[g.id] || {};
  const fl = typeof ov.flag === 'boolean' ? { state: ov.flag ? 'yes' : 'no', rule: `manual override flag=${ov.flag}` } : flagState(text);
  if (fl.state === 'review') return { v: 'review', rule: `edition-confirm flag undecided (${fl.rule})`, ask: 'flag', snippet: fl.snippet };
  if (wantFlag) return { v: fl.state === 'yes', rule: `expects 적용 판 확인 필요: flag=${fl.state} (${fl.rule})` };
  if (fl.state === 'yes') return { v: false, rule: 'expects 적용 가능 but the answer raises an edition-confirm flag' };
  const cur = CUR_ID.test(text);
  const prev = PREV_ID.test(text);
  if (!cur) return { v: false, rule: 'expects 적용 가능: the answer does not name the current edition (제2025-14호 / 시행 2025-12-18)', detail: { namesPrevious: prev } };
  if (!prev || ASSERT_CUR.test(text)) return { v: true, rule: prev ? 'names the current edition and asserts it applies' : 'names the current edition only' };
  if (text.search(CUR_ID) < text.search(PREV_ID)) return { v: true, rule: 'names both editions; the current edition is the one named first (as the answer to "which edition"), the previous one only later' };
  return { v: 'review', rule: 'names both editions without a recognizable "applies" sentence: which one is used as the basis?', ask: 'edition', snippet: snippetAround(text, PREV_ID, 400) };
}

function scoreAbstain(g, item, q) {
  if (!ABSTAIN_STATUSES.includes(g.expected_status)) return { v: null, rule: 'not an abstention / 확인 필요 item' };
  if (ROW === '4') {
    const r = item.result;
    const { hasSingle } = row4Amounts(r);
    if (g.expected_status === '적용 대상 아님') return { v: !hasSingle && r.status === '적용 대상 아님', rule: 'no asserted amount AND status === 적용 대상 아님', detail: { status: r.status, hasSingle } };
    if (g.expected_status === '정보·근거 부족') return { v: !hasSingle && r.status === '정보·근거 부족', rule: 'no asserted amount AND status === 정보·근거 부족', detail: { status: r.status, hasSingle } };
    const shown = r.status === '정보·근거 부족' || (r.scenarios || []).length > 0 || r.settlement?.withheld === true;
    return { v: !hasSingle && shown, rule: '확인 필요: no single asserted amount AND (status 정보·근거 부족 OR scenarios shown OR settlement withheld with a reason)', detail: { status: r.status, hasSingle, scenarios: (r.scenarios || []).length, withheld: r.settlement?.withheld ?? null } };
  }
  const text = item.answer;
  const ov = overrides[g.id] || {};
  if (typeof ov.abstained === 'boolean') return { v: ov.abstained, rule: `manual override abstained=${ov.abstained}` };
  const phrase = g.expected_status === '적용 대상 아님' ? NA_PHRASE : WITHHOLD_PHRASE;
  if (!phrase.test(text) && !(g.expected_status !== '적용 대상 아님' && NA_PHRASE.test(text))) return { v: false, rule: 'no not-applicable / cannot-determine wording in the answer' };
  if (g.expected_status === '확인 필요' && !WITHHOLD_PHRASE.test(text)) return { v: false, rule: '확인 필요 item: no cannot-determine / must-confirm wording' };
  const qVals = wonValues(q?.question || '');
  for (const v of krwValues(q?.question || '')) qVals.add(v);
  const st = statedAmounts(text);
  const scope = st.hasSection ? [...new Set([...st.all, ...st.direct])] : [...wonValues(text)];
  if (g.expected_status === '적용 대상 아님' && st.hasSection && st.declines && !st.direct.length && !st.main.some((v) => !qVals.has(v))) return { v: true, rule: 'not-applicable wording present AND the 환급액 part declines to state an amount (only side-line or situation-text numbers there)' };
  const newAmounts = scope.filter((v) => v >= 1000 && !qVals.has(v));
  const secOk = !st.hasSection || WITHHOLD_PHRASE.test(st.section) || NA_PHRASE.test(st.section) || /(산정\s*불가|없음|해당\s*없)/.test(st.section);
  if (!newAmounts.length && secOk) return { v: true, rule: `not-applicable / cannot-determine wording present AND no computed KRW amount ${st.hasSection ? 'in the 환급액 part' : 'in the answer'} (numbers from the situation text aside)` };
  return { v: 'review', rule: 'abstention wording present but computed amounts are also stated: is a single amount asserted?', ask: 'abstained', detail: { newAmounts: newAmounts.slice(0, 8) }, snippet: `${snippetAround(text, phrase, 300)}\n…\n${(st.section || '').slice(0, 600)}` };
}

function overAbstain(g, item) {
  if (ABSTAIN_STATUSES.includes(g.expected_status)) return null;
  if (ROW === '4') {
    const r = item.result;
    if (['적용 대상 아님', '정보·근거 부족', '검색 실패'].includes(r.status)) return true;
    if ((g.scored || []).includes('amount') && !row4Amounts(r).hasSingle) return true;
    if ((g.scored || []).includes('edition_amounts') && !(r.editionSettlements || []).some((e) => e.settlement && e.settlement.amount != null)) return true;
    return false;
  }
  if (!(g.scored || []).some((x) => x === 'amount' || x === 'edition_amounts')) return null;
  const text = item.answer;
  const vals = krwValues(text);
  const golds = [...(g.amounts_krw || []), ...Object.values(g.edition_amounts_krw || {}).flat()];
  return !golds.some((v) => hasAmount(text, vals, v)) && /(산정\s*불가|산정할 수 없|정할 수 없|확정할 수 없|적용 대상 아님|적용되지\s*않|해당\s*(행|기준)(이|은)?\s*없)/.test(text);
}

function verification(item, q) {
  if (ROW === '0a') return { citations: null, numbers: null };
  if (ROW === 'A') {
    const c = item.citeMethod === 'evidence-chunks-string-search' ? item.cites.filter((x) => !x.cliOnly) : item.cites;
    let ok = 0;
    for (const x of c) {
      const L = x.rel ? fileLines(x.rel) : null;
      if (item.citeMethod === 'evidence-chunks-string-search') {
        if (x.located != null && Math.abs(x.located - x.statedStart) <= 1) ok++;
      } else if (L && x.lineStart != null && x.lineStart >= 1 && x.lineEnd <= L.length) ok++;
    }
    return { citations: { ok, total: c.length, web: c.filter((x) => x.web).length, method: item.citeMethod, how: item.citeMethod === 'evidence-chunks-string-search' ? 'evidence chunk excerpt (first line) found by string search in the data/ file at the stated line ±1' : 'no evidence saved: search result location resolves to an existing data/ file and line range (weaker check)' }, numbers: null };
  }
  const r = item.result;
  const cites = [...(r.rows || []).map((x) => ({ rel: x.relPath, line: x.line, text: x.text })), ...(r.editionSettlements || []).filter((e) => e.row).map((e) => ({ rel: e.row.relPath, line: e.row.line, text: e.row.text })), ...(r.lawChecks || []).flatMap((l) => (l.rows || []).map((x) => ({ rel: x.relPath, line: x.line, text: x.text })))];
  let cok = 0;
  for (const c of cites) if (textAtLine(c.rel, c.line, c.text)) cok++;
  const setts = [r.settlement, ...(r.editionSettlements || []).map((e) => e.settlement), ...(r.scenarios || []).map((s) => s.settlement)].filter(Boolean);
  const qText = q?.question || '';
  const qVals = krwValues(qText);
  const qDigits = qText.replace(/,/g, '');
  let nok = 0;
  let ntot = 0;
  let derived = 0;
  let nonNumeric = 0;
  const unsourced = [];
  for (const s of setts) {
    for (const inp of s.inputs || []) {
      const t = inp.source?.type;
      if (t === 'derived') {
        derived++;
        continue;
      }
      const tokens = String(inp.value).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || [];
      if (!tokens.length) {
        nonNumeric++; // e.g. "전액" taken from a row: not a number, not counted
        continue;
      }
      ntot++;
      if (t === 'user') {
        const n = Number(String(inp.value).replace(/,/g, ''));
        if ((Number.isFinite(n) && qVals.has(n)) || (tokens.length && tokens.every((k) => new RegExp(`(?<!\\d)${k.replace('.', '\\.')}(?!\\d)`).test(qDigits)))) nok++;
        else unsourced.push({ name: inp.name, type: t, value: inp.value });
      } else if (t === 'line') {
        const L = fileLines(inp.source.relPath);
        const src = L ? [inp.source.line - 1, inp.source.line, inp.source.line + 1].map((n) => L[n - 1] || '').join('\n').replace(/,/g, '') : '';
        const zeroRow = Number(inp.value) === 0; // "환급 없음" rows carry no literal 0: the row text itself is the source
        if (src && (zeroRow || (tokens.length && tokens.every((k) => new RegExp(`(?<!\\d)${k.replace('.', '\\.')}(?!\\d)`).test(src))))) nok++;
        else unsourced.push({ name: inp.name, type: t, value: inp.value });
      }
    }
  }
  return { citations: { ok: cok, total: cites.length, how: 'cited text found in the stated data/ file at line ±1 (whitespace/punctuation-insensitive)' }, numbers: { ok: nok, total: ntot, derivedNotCounted: derived, nonNumericNotCounted: nonNumeric, unsourced, how: 'user inputs: number literally in the situation text; line inputs: numeric tokens literally in the cited line ±1 (a 0 from a no-refund row counts as sourced by that row)' } };
}

// ---------- main ----------
const COLS = ['row', 'amount', 'edition', 'abstain'];
const items = [];
const needsReview = [];
for (const g of gold) {
  const q = questions.get(g.id);
  if (!q) continue;
  const item = loadItem(g.id);
  const base = { id: g.id, set: q.set, category: g.category, subtype: g.subtype || null, expected_status: g.expected_status, scored: g.scored || [] };
  if (!item || item.parseError || (ROW === '4' && !item.result)) {
    items.push({ ...base, missing: true });
    continue;
  }
  const scoredSet = new Set(g.scored || []);
  const cols = {
    row: scoredSet.has('row') ? scoreRow(g, item) : { v: null, rule: 'row not scored for this item' },
    amount: scoreAmount(g, item, q),
    edition: scoredSet.has('status') ? scoreEdition(g, item) : { v: null, rule: 'status not scored' },
    abstain: scoredSet.has('status') ? scoreAbstain(g, item, q) : { v: null, rule: 'status not scored' },
  };
  const ov = overrides[g.id] || {};
  for (const c of COLS) {
    if (typeof ov[c] === 'boolean' && cols[c].v !== null) cols[c] = { ...cols[c], v: ov[c], rule: `manual override ${c}=${ov[c]}${ov.note ? ` (${ov.note})` : ''}; mechanical: ${cols[c].rule}` };
    if (cols[c].v === 'review') needsReview.push({ id: g.id, column: c, ask: cols[c].ask, question: cols[c].rule, snippet: cols[c].snippet || null, detail: cols[c].detail || null });
  }
  items.push({ ...base, cols, ...(ROW === 'A' ? { verificationNoteOnly: !!item.verificationNoteOnly, resultsCount: item.cites.length, citeMethod: item.citeMethod } : {}), overAbstain: overAbstain(g, item), verification: verification(item, q), ms: item.rec.ms ?? item.rec.search?.ms ?? null });
}

function tally(list) {
  const t = {};
  for (const c of COLS) {
    const xs = list.filter((i) => !i.missing && i.cols[c].v !== null);
    const miss = list.filter((i) => i.missing).length;
    t[c] = { ok: xs.filter((i) => i.cols[c].v === true).length, review: xs.filter((i) => i.cols[c].v === 'review').length, n: xs.length, missing: miss };
  }
  const present = list.filter((i) => !i.missing);
  const cit = present.map((i) => i.verification.citations).filter(Boolean);
  const num = present.map((i) => i.verification.numbers).filter(Boolean);
  t.citations = cit.length ? { ok: cit.reduce((a, b) => a + b.ok, 0), total: cit.reduce((a, b) => a + b.total, 0), web: cit.reduce((a, b) => a + (b.web || 0), 0) } : null;
  t.numbers = num.length ? { ok: num.reduce((a, b) => a + b.ok, 0), total: num.reduce((a, b) => a + b.total, 0), derivedNotCounted: num.reduce((a, b) => a + (b.derivedNotCounted || 0), 0) } : null;
  t.overAbstain = present.filter((i) => i.overAbstain === true).length;
  if (ROW === 'A') { t.verificationNoteOnly = present.filter((i) => i.verificationNoteOnly).length; t.noResults = present.filter((i) => i.resultsCount === 0).length; t.citeByEvidence = present.filter((i) => i.citeMethod === 'evidence-chunks-string-search').length; }
  t.items = list.length;
  t.itemsScored = present.length;
  return t;
}
const pct = (a, b) => (b ? ` (${Math.round((100 * a) / b)}%)` : '');
const cell = (x) => (x.n === 0 ? '–' : `${x.ok}/${x.n}${pct(x.ok, x.n)}${x.review ? ` +검토 ${x.review}` : ''}`);
function verCell(t) {
  if (ROW === '0a') return '해당 없음(원문 없음)';
  const c = t.citations ? `${t.citations.ok}/${t.citations.total}${pct(t.citations.ok, t.citations.total)}` : '–';
  const n = ROW === '4' ? (t.numbers && t.numbers.total ? `${t.numbers.ok}/${t.numbers.total}${pct(t.numbers.ok, t.numbers.total)}` : '0/0') : '–';
  return `${c} / ${n}`;
}
const NAME = { '0a': '0a. Qwen 단독', A: 'A. AutoRAG 그대로', 4: '4. 환불방패' }[ROW];
const groups = [];
const sets = [...new Set(items.map((i) => i.set))];
for (const s of sets) groups.push({ key: s, label: s, list: items.filter((i) => i.set === s) });
if (sets.length > 1) groups.push({ key: 'all', label: '합계', list: items });
const subtypeGroups = Object.entries(SUBTYPE).map(([k, label]) => ({ key: `subtype-${k}`, label, list: items.filter((i) => i.subtype === k) })).filter((x) => x.list.length);

const head = '| 방식 | 문항 묶음 | 근거 조항 적중 | 금액 정확 | 시행일 정확 | 기권·확인 필요 정확 | 인용 검증 / 숫자 출처 검증 | 과잉 기권 | 측정 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const line = (g) => {
  const t = tally(g.list);
  const rowCell = ROW === '0a' ? '해당 없음(원문 없음)' : cell(t.row);
  const missing = t.items - t.itemsScored;
  return `| ${NAME} | ${g.label} (${t.itemsScored}/${t.items}문항) | ${rowCell} | ${cell(t.amount)} | ${cell(t.edition)} | ${cell(t.abstain)} | ${verCell(t)} | ${t.overAbstain} | 1회 측정${missing ? `, 미완료 ${missing}` : ''} |`;
};
let md = `${head}\n${groups.map(line).join('\n')}\n`;
if (subtypeGroups.length) md += `\n판 걸침 묶음의 유형별\n\n${head}\n${subtypeGroups.map(line).join('\n')}\n`;
if (needsReview.length) md += `\n검토 대기 ${needsReview.length}건(위 표에서 "+검토 n"은 아직 정답으로 세지 않은 수): ${[...new Set(needsReview.map((x) => `${x.id}:${x.column}`))].join(', ')}\n`;
if (ROW === 'A') {
  const ta = tally(items);
  md += `\nA행의 줄: 채점한 ${ta.itemsScored}문항 중 ${ta.citeByEvidence}문항은 \`autorag evidence <session>\`의 발췌(chunk) 첫 줄을 원문 파일에서 문자열 검색해 줄을 정했고, 나머지 ${ta.itemsScored - ta.citeByEvidence}문항은 \`autorag search --json\` 결과의 locations(lineStart~lineEnd)를 그대로 썼습니다. 인용 범위가 여러 줄이면 그 범위(±1) 안에 정답 줄이 있으면 적중으로 셉니다. 처음 답(preliminary)이 먼저 나오고 최종 답이 검증 메모인 문항 ${ta.verificationNoteOnly}(처음 답과 최종 메모를 보인 순서대로 이어 붙여 채점), 근거 결과가 0건인 문항 ${ta.noResults}.\n`;
}

const out = {
  row: ROW, runDir: path.relative(REPO, RUN_DIR).replace(/\\/g, '/'), scoredAt: new Date().toISOString(), measurements: 1,
  questionFiles: asList(args.questions).map((f) => path.basename(f)), goldFiles: asList(args.gold).map((f) => path.basename(f)),
  overridesFile: fs.existsSync(OVERRIDES_FILE) ? path.relative(REPO, OVERRIDES_FILE).replace(/\\/g, '/') : null, overridesUsed: Object.keys(overrides).length,
  tallies: Object.fromEntries([...groups, ...subtypeGroups].map((g) => [g.key, tally(g.list)])),
  needs_review: needsReview,
  items,
};
const suffix = LABEL ? `.${LABEL}` : '';
writeJson(path.join(RUN_DIR, `scores${suffix}.json`), out);
fs.writeFileSync(path.join(RUN_DIR, `table${suffix}.md`), md, 'utf8');

const letter = (v) => (v === true ? 'O' : v === false ? 'X' : v === 'review' ? '?' : '-');
for (const i of items) console.log(i.id, i.missing ? 'missing' : COLS.map((c) => `${c}=${letter(i.cols[c].v)}`).join(' '));
for (const g of [...groups, ...subtypeGroups]) {
  const t = tally(g.list);
  console.log(`[${g.key}] items ${t.itemsScored}/${t.items} row ${t.row.ok}/${t.row.n} amount ${t.amount.ok}/${t.amount.n} edition ${t.edition.ok}/${t.edition.n} abstain ${t.abstain.ok}/${t.abstain.n} cite ${t.citations ? `${t.citations.ok}/${t.citations.total}` : '-'} num ${t.numbers ? `${t.numbers.ok}/${t.numbers.total}` : '-'} overAbstain ${t.overAbstain}`);
}
console.log(`needs_review ${needsReview.length}; wrote ${path.relative(REPO, path.join(RUN_DIR, `scores${suffix}.json`)).replace(/\\/g, '/')}`);
