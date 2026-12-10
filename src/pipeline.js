// Main path: structure (Qwen) -> retrieve (AutoRAG Lite) -> edition (code) -> lawcheck (code) ∥ judge (Qwen)
// -> verify (code) -> settle (code) -> message (Qwen) -> report (AutoRAG recordReport).
import { getCalls } from './calllog.js';
import { loadCorpus, getFile, getLine, counterpartOf, findQuote, findQuoteUnique, locateQuote, numbersInLine } from './corpus.js';
import { retrieve, buildBlocks, initRetriever } from './retrieve.js';
import { structureCase, fallbackStructured } from './structure.js';
import { judgeCase } from './judge.js';
import { makeVerifier, isUserNumber } from './verify.js';
import { userUnits } from './structure.js';
import { settleProrata, settleDailyDeduct, settleRatio, settleFull, settleZero, withhold, parseRatio, ratioInText, ratiosInText, conditionOf, parseDayCondition, deriveBrackets, bracketsContaining } from './settle.js';
import { REVISION_DATE, editionFromDates, finalizeNotice, rowsDiffer, buildSideBySide, mainColumns } from './edition.js';
import { runLawChecks } from './lawcheck.js';
import { writeMessageChecked, fallbackMessage, DISCLAIMER } from './message.js';

export const CHECKLIST = [
  { item: '계약 관련 근거자료(계약서, 영수증 등)', official: true },
  { item: '사업자에게 이의를 제기한 자료 사본(서면, 전자문서, 게시판 글 등)', official: true },
  { item: '결제 내역(카드 전표, 이체 확인증) — 권장(공식 목록 외)', official: false },
  { item: '사진(시설·제품 상태, 안내문, 광고 화면) — 권장(공식 목록 외)', official: false },
  { item: '통화 녹취, 문자·메신저 대화 — 권장(공식 목록 외)', official: false },
];

const STEP_LABELS = {
  mydata: '내 자료 탐색 (AutoRAG Agent) + 사실 대조 (Qwen + 코드)',
  structure: '상황 구조화 (Qwen)',
  retrieve: '원문 검색 (AutoRAG Lite)',
  edition: '판 가리기 (코드)',
  lawcheck: '법령 전수 점검 (코드 + 재검색)',
  judge: '행 판별·숫자 추출 (Qwen)',
  verify: '인용·숫자 원문 대조 (코드)',
  settle: '정산 (코드)',
  message: '업체 메시지 작성 (Qwen)',
  report: '결과 저장 (AutoRAG recordReport)',
};

const badgeOf = (f) => (f?.edition === 'law' ? '법령' : '권고 고시');
const squash = (t) => String(t ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}/%]/gu, '');

// A chosen table is read whole when it has fewer lines than this: a day-bracket table cut at the hit range
// loses the far brackets (a case 23 days out saw only the rows from 19 days in). Longer tables keep hit ranges ±6.
const GOSI_WHOLE_UNDER = Number(process.env.REFUND_WHOLE_TABLE_UNDER || 130);

/** Merge hits of several queries and choose which files the judge reads. Pure given the corpus. */
export function selectBlocks(hitLists, structured, { maxTables = 2, maxLawFiles = 2 } = {}) {
  const groups = new Map(); // key: table slug (both editions) or law file
  const lawFiles = new Map();
  hitLists.forEach((hits, qi) => {
    for (const h of hits || []) {
      const f = getFile(h.relPath);
      if (!f) continue;
      if (f.edition === 'current' || f.edition === 'previous') {
        const cur = f.edition === 'current' ? f.relPath : counterpartOf(f.relPath);
        const prev = f.edition === 'previous' ? f.relPath : counterpartOf(f.relPath);
        const key = cur || prev;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { key, cur, prev, best: 0, queries: new Set(), hits: [] }));
        g.best = Math.max(g.best, h.score ?? 0);
        g.queries.add(qi);
        g.hits.push(h);
      } else {
        let g = lawFiles.get(f.relPath);
        if (!g) lawFiles.set(f.relPath, (g = { relPath: f.relPath, best: 0, queries: new Set(), hits: [] }));
        g.best = Math.max(g.best, h.score ?? 0);
        g.queries.add(qi);
        g.hits.push(h);
      }
    }
  });
  const cands = (structured?.industryCandidates || []).map(squash).filter((c) => c.length >= 2);
  const rank = (g) => {
    let s = g.best + 0.25 * (g.queries.size - 1);
    const slug = squash(getFile(g.key || g.relPath)?.slug || '');
    if (slug && cands.some((c) => slug.includes(c) || c.includes(slug))) s += 0.6;
    return s;
  };
  const ranked = [...groups.values()].map((g) => ({ g, s: rank(g) })).sort((a, b) => b.s - a.s);
  const top = ranked.length ? ranked[0].s : 0;
  const chosen = ranked.filter((x, i) => i < maxTables && (i === 0 || x.s >= top * 0.6)).map((x) => x.g);
  const gosiHits = [];
  for (const g of chosen) {
    for (const rel of [g.cur, g.prev]) {
      if (!rel) continue;
      const own = g.hits.filter((h) => h.relPath === rel);
      const other = g.hits.filter((h) => h.relPath !== rel);
      const total = getFile(rel).lines.length;
      // the counterpart edition is always loaded; ranges hit in one edition are read in the other too
      for (const h of [...own, ...other]) gosiHits.push({ relPath: rel, lineStart: Math.min(h.lineStart, total), lineEnd: Math.min(h.lineEnd, total), score: h.score });
      if (!own.length && !other.length) gosiHits.push({ relPath: rel, lineStart: 1, lineEnd: total, score: 0 });
    }
  }
  const laws = [...lawFiles.values()].sort((a, b) => b.best + 0.25 * b.queries.size - (a.best + 0.25 * a.queries.size)).slice(0, maxLawFiles);
  const lawHits = laws.flatMap((g) => g.hits);
  const blocks = [...buildBlocks(gosiHits, { pad: 6, wholeFileIfLinesUnder: GOSI_WHOLE_UNDER }), ...buildBlocks(lawHits, { pad: 1, wholeFileIfLinesUnder: 22 })];
  return { blocks, tables: chosen.map((g) => ({ current: g.cur, previous: g.prev, score: Number(g.best.toFixed(3)) })) };
}

function frameFor(judgeFrame, calc) {
  if (judgeFrame) return judgeFrame;
  if (calc?.type === 'prorata') return '이용 비례 공제';
  if (calc?.type === 'full') return '청약철회 전액 환급';
  return '남은 날 구간표';
}

/** calc spec from the judge + verified row -> Settlement. All numbers get a source or the amount is withheld. */
/**
 * Pure: may this ratio be used for the row's calculation? From the 해결기준 cell (4th, " | "-separated), or from
 * another cell of the same line when that sentence defines a quantity the 해결기준 cell uses ("위약금은 이용료의 1/10").
 * Statute lines (fewer than 4 cells): the whole line. -> 'solution' | 'definition' | 'line' | null
 */
export function ratioAllowedInLine(value, lineText) {
  const r = parseRatio(value);
  if (!r) return null;
  const cols = String(lineText ?? '').split(' | ');
  if (cols.length < 4) return ratioInText(r, lineText) ? 'line' : null;
  const solution = cols[3];
  if (ratioInText(r, solution)) return 'solution';
  for (const [i, cell] of cols.entries()) {
    if (i === 3) continue;
    for (const sent of cell.split(/\s\*\s|\*|[.。]\s|ㆍ/)) {
      if (!ratioInText(r, sent)) continue;
      const m = sent.match(/(위약금|공제액|배상액|반환금액)\s*(?:은|는|이란|이라\s*함은)/);
      if (m && solution.includes(m[1])) return 'definition';
    }
  }
  return null;
}

/** Pure: the 이용 비례 formula written in the 해결기준 cell -> { unit, sign } | null (sign from the text, not the model). */
export function prorataShape(lineText) {
  const cols = String(lineText ?? '').split(' | ');
  const cell = (cols.length >= 4 ? cols[3] : String(lineText ?? '')).normalize('NFKC');
  const m = cell.match(/이용료\s*[-–−]\s*\(\s*이용료\s*[×x*]\s*이미\s*(경과한\s*기간|이용한\s*횟수)/);
  if (!m) return null;
  const after = cell.slice(m.index + m[0].length);
  const s = after.match(/\]\s*([+\-–−])\s*위약금/);
  return { unit: /횟수/.test(m[1]) ? '회' : '일', sign: s ? (s[1] === '+' ? '+' : '-') : '0' };
}

export function computeCalc(calc, row, ctx) {
  const { st, v, situation, judgeFrame } = ctx;
  const frame = frameFor(judgeFrame, calc);
  const U = { type: 'user' };
  // a value read from a verified line of the user's own documents carries that line as its source
  const srcOf = (key) => (st.evidenceSources?.[key]?.type === 'evidence' ? st.evidenceSources[key] : U);
  // E: 총비용 / 납부액 / 계약금 are never substituted for one another
  const BASE_LABEL = { amountPaid: '낸 금액', totalCost: '계약 총액(총비용)', deposit: '계약금' };
  const moneyOf = (key) => (Object.hasOwn(BASE_LABEL, key) && st[key] != null ? { value: st[key], key } : null);
  const need = (labels, offer) => {
    const w = withhold(frame, `필요한 값이 상황문에 없음: ${labels.join(', ')} (다른 금액·날짜로 대신하지 않음)`, offer);
    w.missingInputs = labels;
    return w;
  };
  const lineText = row.text ?? getLine(row.relPath, row.line) ?? '';
  const cols = lineText.split(' | ');
  const solution = cols.length >= 4 ? cols[3] : lineText; // 해결기준 칸 (statute lines: the whole line)
  const isDayRow = (text) => {
    const c = conditionOf(text);
    return !!(c && parseDayCondition(c.cond));
  };
  // B: a ratio comes from the basis row's own line. Another line of the same file is accepted only as a
  // definition line: the basis row itself states no ratio, neither line is a day-bracket row, and that
  // line names the quantity (위약금/공제/환급/배상/반환).
  const ratioSource = (value, hintLine, what) => {
    const own = v.ratio(value, row.relPath, row.line, { count: false });
    if (own && ratioAllowedInLine(value, lineText)) return own;
    if (own) {
      v.discarded.numbers += 1;
      v.note(`${what} 버림: ${value} 은(는) ${row.relPath}:${row.line} 의 해결기준 칸에도, 그 칸이 쓰는 항목의 정의 문장에도 없음(다른 유형의 비고)`);
      return null;
    }
    if (Number.isInteger(hintLine) && hintLine !== row.line) {
      const other = getLine(row.relPath, hintLine);
      if (other != null && !ratiosInText(mainColumns(lineText)).length && !isDayRow(lineText) && !isDayRow(other) && /위약금|공제|환급|배상|반환/.test(other)) {
        const src = v.ratio(value, row.relPath, hintLine, { count: false });
        if (src) return src;
      }
    }
    v.discarded.numbers += 1;
    v.note(`${what} 버림: ${value ?? '?'} 이(가) 기준 행 ${row.relPath}:${row.line} 에 없음${Number.isInteger(hintLine) && hintLine !== row.line ? ` (모델이 든 줄 ${hintLine}은 다른 행)` : ''}`);
    return null;
  };
  if (!calc || calc.type === 'none') return withhold(frame, calc?.why ? `금액을 정하는 줄이 아님: ${calc.why}` : '이 줄은 금액을 정하지 않음(원문 인용만 표시)', st.vendorOffer);
  // C: when the 해결기준 cell writes the 이용 비례 formula, its shape (type, unit, sign) is read from the text;
  // the model's type and penaltySign are ignored
  const shape = prorataShape(lineText);
  if (shape) {
    if (calc.type !== 'prorata' || calc.penaltySign !== shape.sign || (calc.unit && calc.unit !== shape.unit)) v.note(`계산 형태는 원문 식으로 고정: 모델 ${calc.type}/${calc.penaltySign ?? '-'} 무시`);
    calc = { ...calc, type: 'prorata', unit: shape.unit, penaltySign: shape.sign };
  }

  if (calc.type === 'prorata') {
    const byCount = calc.unit === '회';
    const used = byCount ? st.usedCount : st.elapsedDays;
    const total = byCount ? st.totalCount : st.contractDays;
    const missing = [];
    if (st.amountPaid == null) missing.push('낸 금액');
    if (used == null) missing.push(byCount ? '이용 횟수' : '경과 일수(개시일·통보일)');
    if (total == null) missing.push(byCount ? '계약 횟수' : '계약 일수(이용 기간)');
    if (missing.length) return need(missing, st.vendorOffer);
    const sign = calc.penaltySign === '+' ? 1 : calc.penaltySign === '0' ? 0 : -1;
    // D: "no penalty" is not believed when the cited line itself states a penalty ratio
    if (sign === 0 && /위약금/.test(lineText) && ratiosInText(lineText).length)
      return withhold(frame, '인용한 줄에 위약금 비율이 적혀 있는데 판별 결과는 위약금 없음이어서 금액을 내지 않음', st.vendorOffer);
    let penaltySource = null;
    if (sign !== 0) {
      penaltySource = ratioSource(calc.penaltyRatio, calc.penaltyLine, '위약금 비율');
      if (!penaltySource) return withhold(frame, `위약금 비율 ${calc.penaltyRatio ?? ''} 이(가) 인용한 줄에 없어 금액을 내지 않음`, st.vendorOffer);
    }
    return settleProrata({
      base: st.amountPaid,
      used,
      total,
      usedAlt: byCount ? null : st.elapsedDaysAlt,
      altNote: byCount ? null : `해지 통보일을 경과 일수에 넣으면 ${st.elapsedDaysAlt}일. "이미 경과한 기간"에 통보일을 넣는지는 원문에 없음`,
      unit: byCount ? '회' : '일',
      penaltyRatio: calc.penaltyRatio,
      penaltySign: sign,
      vendorOffer: st.vendorOffer,
      sources: { base: srcOf('amountPaid'), used: byCount ? srcOf('usedCount') : st.daySources.elapsedDays, total: byCount ? srcOf('totalCount') : st.daySources.contractDays, penaltyRatio: penaltySource },
    });
  }

  if (calc.type === 'ratio') {
    const base = moneyOf(calc.base);
    const offer = calc.mode === 'penalty' ? st.vendorPenaltyClaim : st.vendorOffer;
    if (!calc.mode) return withhold(frame, '환급·공제·위약금 중 어느 비율인지 정해지지 않음', offer);
    if (!base) return need([BASE_LABEL[calc.base] || calc.baseName], offer);
    const src = ratioSource(calc.ratio, calc.ratioLine, '비율');
    if (!src) return withhold(frame, `비율 ${calc.ratio ?? ''} 이(가) 인용한 줄에 없어 금액을 내지 않음`, offer);
    // Vendor at fault and the cell itself says "… 환급 및 … 배상": the consumer receives the deposit back plus the
    // compensation. Both parts are read from the cell; the deposit is never replaced by another amount.
    if (st.faultSide === '사업자' && /환급\s*(및|과|하고)[^|]*배상/.test(solution)) {
      if (st.deposit == null) return need([BASE_LABEL.deposit], st.vendorOffer);
      return settleRatio({ frame, base: base.value, baseName: calc.baseName, ratio: calc.ratio, mode: 'compensation', plus: { name: '계약금 환급', value: st.deposit, source: srcOf('deposit') }, vendorOffer: st.vendorOffer, sources: { base: srcOf(base.key), ratio: src } });
    }
    // a penalty row when the consumer has already paid the whole base amount: 기준 환급액 = 낸 돈 − 위약금.
    // (when only a deposit was paid, e.g. a wedding hall, the penalty itself is shown as '기준 위약금')
    if (calc.mode === 'penalty' && st.amountPaid != null && st.amountPaid === base.value && (st.deposit == null || st.deposit === st.amountPaid)) {
      const r = settleRatio({ frame, base: base.value, baseName: calc.baseName, ratio: calc.ratio, mode: 'deduct', vendorOffer: st.vendorOffer, sources: { base: srcOf(base.key), ratio: src } });
      if (!r.withheld) r.altNote = [r.altNote, '낸 돈 전액에서 원문 행의 위약금 비율을 뺀 금액'].filter(Boolean).join(' / ');
      return r;
    }
    return settleRatio({ frame, base: base.value, baseName: calc.baseName, ratio: calc.ratio, mode: calc.mode, vendorOffer: offer, sources: { base: srcOf(base.key), ratio: src } });
  }

  if (calc.type === 'full') {
    // D: 전액 환급 must be what the line says; a line that sets a penalty/deduction ratio is not a full refund
    // full only when the 해결기준 cell says 전액 and states no ratio and no 위약금
    // The cell is read clause by clause: "ㅇ 계약금 환급", "평일 전액 환급. 주말과 공휴일은 10% 공제 후 환급".
    // A clause counts as a full refund when it says 환급/반환/환불 (or 전액) and carries no ratio, 위약금, 공제 or negation.
    const clauses = String(solution).split(/[.。]|다만|단,/).map((c) => c.trim()).filter(Boolean);
    const isFullClause = (c) => /전액|환급|반환|환불/.test(c) && !ratiosInText(c).length && !/위약금|공제|배상|불가|없|아니|못|않/.test(c);
    const fullClauses = clauses.filter(isFullClause);
    if (!fullClauses.length) {
      return /위약금/.test(solution) || ratiosInText(solution).length
        ? withhold(frame, '인용한 줄의 해결기준에 위약금이나 비율이 적혀 있어 전액 환급으로 계산하지 않음', st.vendorOffer)
        : withhold(frame, '인용한 줄의 해결기준에 전액 환급 문구가 없어 금액을 내지 않음', st.vendorOffer);
    }
    const mixedCell = clauses.some((c) => ratiosInText(c).length || /위약금/.test(c));
    const base = moneyOf(calc.base);
    if (!base) return need([BASE_LABEL[calc.base] || calc.baseName], st.vendorOffer);
    const deductions = [];
    for (const d of calc.deductions || []) {
      // a fixed deduction must be written with the unit 원 ("15일" is not 15원)
      if (!Number.isInteger(d.value) || !userUnits(situation).amounts.has(d.value)) {
        v.discarded.numbers += 1;
        v.note(`공제액 버림: ${d.name} ${d.value ?? '?'} 이(가) 상황문에 없음`);
        return withhold(frame, `공제액 ${d.name}의 금액이 상황문에 없어 금액을 내지 않음`, st.vendorOffer);
      }
      deductions.push({ name: d.name, value: d.value, source: U });
    }
    const s = settleFull({ frame, base: base.value, baseName: calc.baseName, deductions, vendorOffer: st.vendorOffer, sources: { base: srcOf(base.key) } });
    if (!s.withheld) {
      s.inputs.push({ name: '전액 환급(원문 행)', value: '전액', source: { type: 'line', relPath: row.relPath, line: row.line } });
      if (mixedCell) s.altNote = [s.altNote, '같은 줄에 조건에 따라 공제 비율이 적용되는 경우가 함께 적혀 있음. 원문 줄의 조건을 확인할 것'].filter(Boolean).join(' / ');
    }
    return s;
  }

  if (calc.type === 'dailyDeduct') {
    // the cited line must itself state the shape: a posted per-day fee multiplied by a number of days
    if (!/1일[^|]{0,12}(교습비|요금|이용료)[^|]{0,8}×[^|]*일수/.test(lineText)) return withhold(frame, '인용한 줄에 1일 요금 × 일수 산식이 없어 금액을 내지 않음', st.vendorOffer);
    const base = moneyOf('amountPaid');
    if (!base) return need([BASE_LABEL.amountPaid], st.vendorOffer);
    const units = userUnits(situation);
    if (!Number.isInteger(calc.dailyRate) || !units.amounts.has(calc.dailyRate) || calc.dailyRate === base.value) return need(['고지된 1일 요금'], st.vendorOffer);
    // a day count written as a duration ("9일 쓰고", "9일간 이용"), not the day of a date
    const usedInText = Number.isInteger(calc.usedDays) && new RegExp(`(?<![\\d월/-]\\s?)(?<!\\d\\.)${calc.usedDays}\\s*일\\s*(간|동안|쓰|썼|이용|사용|다니|다녔)`).test(String(situation).normalize('NFKC'));
    if (!usedInText && !(Number.isInteger(calc.usedDays) && units.days.has(calc.usedDays))) return need(['사용 일수'], st.vendorOffer);
    return settleDailyDeduct({ frame, base: base.value, baseName: '이미 낸 금액', dailyRate: calc.dailyRate, usedDays: calc.usedDays, vendorOffer: st.vendorOffer, sources: { base: srcOf('amountPaid'), dailyRate: U, usedDays: U, formula: { type: 'line', relPath: row.relPath, line: row.line } } });
  }

  if (calc.type === 'zero') {
    // D: 환급 없음 must be what the line says, and a line with a ratio is not a zero row
    if (!/(환급|반환|환불)[^|]{0,20}(불가|없|아니|못|않)|위약금으로|청구할 수 없|환급\s*없음/.test(solution) || ratiosInText(solution).length)
      return withhold(frame, '인용한 줄에 환급 불가 문구가 없거나 비율이 적혀 있어 0원으로 확정하지 않음', st.vendorOffer);
    return settleZero({ frame, vendorOffer: st.vendorOffer, source: { type: 'line', relPath: row.relPath, line: row.line } });
  }
  if (calc.type === '__never__') return settleZero({ frame, vendorOffer: st.vendorOffer, source: { type: 'line', relPath: row.relPath, line: row.line } });
  return withhold(frame, '정산 틀에 맞지 않음', st.vendorOffer);
}

/** One edition's judged row -> verified row, verified brackets, settlement. */
export function resolveEdition(edKey, je, ctx) {
  const { st, v } = ctx;
  if (!je) return null;
  if (je.noRow) return { edition: edKey, hasRow: false, why: je.why, row: null, brackets: [], settlement: null, calc: null };
  const f = getFile(je.file);
  if (!f) {
    v.discarded.quotes += 1;
    v.note(`인용 버림: 없는 파일 ${je.file}`);
    return null;
  }
  if ((edKey === 'previous') !== (f.edition === 'previous')) {
    v.discarded.quotes += 1;
    v.note(`인용 버림: ${je.file} 은(는) ${edKey === 'previous' ? '직전판' : '현행판'} 파일이 아님`);
    return null;
  }
  const frame = frameFor(ctx.judgeFrame, je.calc);
  const baseQ = v.quote({ relPath: f.relPath, line: je.line, quote: je.quote }, { what: '기준 행 인용' });
  const condAt = (n) => {
    const text = getLine(f.relPath, n);
    const c = text == null ? null : conditionOf(text);
    return c && parseDayCondition(c.cond) ? c : null;
  };
  const modelBrackets = (je.brackets || []).filter((b) => v.lineExists(f.relPath, b.line));
  const anchor = condAt(je.line) || modelBrackets.map((b) => condAt(b.line)).find(Boolean) || null;
  if (!anchor && !modelBrackets.length) {
    // not a day-bracket row: the cited row itself is the basis
    if (!baseQ.ok) return null;
    const row = { relPath: baseQ.relPath, line: baseQ.line, text: baseQ.text };
    return { edition: edKey, hasRow: true, file: f, row, brackets: [], settlement: computeCalc(je.calc, row, ctx), calc: je.calc, pickedBy: 'model' };
  }
  // 남은 날 구간표: the model only says which side of the table applies (the prefix of its line).
  // Bounds are read in code from each line's condition text; the row is picked in code from daysUntilEvent.
  // No fallback to the model's row: anything unread or missing withholds the amount.
  const shown = baseQ.ok ? { relPath: baseQ.relPath, line: baseQ.line, text: baseQ.text } : null;
  const held = (reason, missingInputs, brackets = []) => {
    if (!shown) return null;
    const settlement = withhold(frame, reason, st.vendorOffer);
    if (missingInputs) settlement.missingInputs = missingInputs;
    return { edition: edKey, hasRow: true, file: f, row: shown, brackets, settlement, calc: null, pickedBy: 'none' };
  };
  if (!anchor) return held('구간표의 날짜 조건을 원문 줄에서 읽지 못해 금액을 내지 않음');
  const side = f.lines.map((text, i) => ({ line: i + 1, text })).filter((l) => l.line > 2 && conditionOf(l.text)?.prefix === anchor.prefix && /일\s*전|당일/.test(conditionOf(l.text).cond));
  const derived = deriveBrackets(side);
  if (!derived.ok) {
    v.discarded.numbers += 1;
    v.note(`구간 경계 버림: ${f.relPath} ${derived.unreadable.join(', ')}번째 줄의 날짜 조건을 읽지 못함`);
    return held('구간표에 날짜 조건을 읽지 못한 줄이 있어 금액을 내지 않음');
  }
  const brackets = derived.brackets.map((b) => {
    const mb = modelBrackets.find((x) => x.line === b.line);
    const ratio = mb?.calc?.type === 'ratio' && v.ratio(mb.calc.ratio, f.relPath, b.line, { what: '구간 비율' }) ? parseRatio(mb.calc.ratio)?.display ?? null : null;
    return { ...b, ratio, calc: mb?.calc ?? null };
  });
  if (st.daysUntilEvent == null) return held('예정일까지 남은 일수(통보일·예정일)가 상황문에 없어 구간을 고르지 않음', ['통보일과 예정일(또는 예정일까지 남은 일수)'], brackets);
  const hits = bracketsContaining(brackets, st.daysUntilEvent);
  if (hits.length !== 1) return held(hits.length ? '남은 일수가 원문 구간 두 곳에 걸려 금액을 내지 않음' : `남은 일수 ${st.daysUntilEvent}일에 맞는 구간이 원문 줄에 없어 금액을 내지 않음`, null, brackets);
  const mine = hits[0];
  const row = { relPath: f.relPath, line: mine.line, text: mine.text };
  // the calc of the code-picked line: the model's entry for that same line (its numbers are checked against that line)
  const calc = mine.line === je.line && je.calc && je.calc.type !== 'none' ? je.calc : mine.calc;
  if (!calc || calc.type === 'none') {
    const settlement = withhold(frame, `코드가 고른 줄(${mine.line}번째)의 계산 규칙을 확인하지 못해 금액을 내지 않음`, st.vendorOffer);
    return { edition: edKey, hasRow: true, file: f, row, brackets, settlement, calc: null, pickedBy: 'code' };
  }
  const settlement = computeCalc(calc, row, ctx);
  return { edition: edKey, hasRow: true, file: f, row, brackets, settlement, calc, pickedBy: 'code' };
}

/**
 * A scenario's amount goes through the same code row selection as the main path: on a day-bracket row the row is
 * picked in code from daysUntilEvent (resolveEdition); when that cannot be done the cited row is shown with no amount.
 */
export function scenarioSettlement(sc, q, ctx) {
  const c = conditionOf(q.text);
  if (!(c && parseDayCondition(c.cond))) return computeCalc(sc.calc, { relPath: q.relPath, line: q.line, text: q.text }, ctx);
  const r = resolveEdition(getFile(q.relPath)?.edition === 'previous' ? 'previous' : 'current', { file: q.relPath, line: q.line, quote: sc.quote, calc: sc.calc, brackets: [] }, ctx);
  if (r?.settlement && r.row?.line === q.line) return r.settlement;
  const frame = frameFor(ctx.judgeFrame, sc.calc);
  const why = r?.row && r.row.line !== q.line ? `남은 일수로 코드가 고른 줄(${r.row.line}번째)이 시나리오가 든 줄(${q.line}번째)과 달라 금액을 내지 않음` : r?.settlement?.withheldReason || '시나리오의 구간을 코드로 확인하지 못해 금액을 내지 않음';
  return withhold(frame, why, ctx.st.vendorOffer);
}

/** J: the early judge is reused only when it read, and actually chose, the table that leads the final selection. */
export function canReuseSpeculative(specTables, chosenRelPath, finalTables) {
  const lead = finalTables?.[0];
  const specLead = specTables?.[0];
  if (!lead || !specLead) return false;
  if ((specLead.current || specLead.previous) !== (lead.current || lead.previous)) return false;
  return !!chosenRelPath && (chosenRelPath === lead.current || chosenRelPath === lead.previous);
}

function outcomeOf(side) {
  if (!side || !side.hasRow) return null;
  const c = side.calc;
  if (c && c.type !== 'none') {
    // the rule, in one written form: "90%" and "100분의 90" are the same ratio; "10% 공제" is "90% 환급"
    const r = parseRatio(c.ratio ?? c.penaltyRatio);
    const deduct = c.mode === 'deduct';
    const ratio = r ? `${deduct ? r.den - r.num : r.num}/${r.den}` : null;
    return { type: c.type, ratio, mode: deduct ? 'refund' : c.mode ?? c.penaltySign ?? null, extras: (c.deductions || []).length };
  }
  return null;
}

const withTimeout = (p, ms, onTimeout) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(onTimeout), ms))]);

export async function runCase(situationText, { onStep, onPartial, useMyData = false, onMyDataProgress } = {}) {
  const situation = String(situationText ?? '').trim();
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  const seqBefore = getCalls({ sinceSeq: 0 }).at(-1)?.seq ?? 0;
  const timings = {};
  const emit = (step, state, extra = {}) => {
    try {
      onStep?.({ step, label: STEP_LABELS[step], state, ...extra });
    } catch {
      /* a listener must not break the run */
    }
  };
  const begin = (step) => {
    const at = performance.now();
    emit(step, 'start');
    return (summary, state = 'done') => {
      const ms = Math.round(performance.now() - at);
      timings[step] = ms;
      emit(step, state, { ms, summary });
      return ms;
    };
  };

  const corpus = loadCorpus();
  const anyCurrent = [...corpus.files.values()].find((f) => f.edition === 'current');
  const result = {
    id: `case-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    startedAt,
    ms: 0,
    situation,
    structured: null,
    status: '정보·근거 부족',
    statusReason: '',
    toConfirm: [],
    editionNotice: finalizeNotice({ contractBeforeRevision: null, straddle: false }, null),
    rows: [],
    settlement: null,
    editionSettlements: [],
    sideBySide: null,
    lawChecks: [],
    scenarios: [],
    message: null,
    checklist: CHECKLIST,
    discarded: { quotes: 0, numbers: 0, notes: [] },
    indexInfo: { noticeNo: '제2025-14호', effectiveDate: REVISION_DATE, collectedAt: anyCurrent?.collectedAt ?? null },
    disclaimer: DISCLAIMER,
    callSeqRange: [seqBefore + 1, seqBefore],
    timings,
  };
  const finish = () => {
    result.ms = Math.round(performance.now() - t0);
    result.callSeqRange = [seqBefore + 1, getCalls({ sinceSeq: 0 }).at(-1)?.seq ?? seqBefore];
    return result;
  };

  // ---- 1. structure (Qwen) ∥ a first retrieval with the user's own words
  const endStructure = begin('structure');
  const earlyRetrieve = initRetriever()
    .then(() => retrieve(situation.slice(0, 400), { topK: 10 }))
    .catch((e) => ({ hits: [], unsearched: [{ reason: String(e?.message || e) }], ms: 0 }));
  // speculative judge: starts as soon as the first retrieval is back, in parallel with structuring.
  // It is kept only if the final block selection (after the formal query) still leads with the same table.
  // my data: AutoRAGAgent explores the connected personal folder while the request is structured
  const myDataPromise = useMyData
    ? import('./evidence.js').then((ev) => ev.exploreMyData({ request: situation, onProgress: (p) => { try { onMyDataProgress?.(p); } catch { /* ignore */ } } }).then((r) => ({ ev, r }), (e) => ({ ev, e })))
    : null;
  const speculative = process.env.REFUND_SPECULATIVE === '0' || useMyData
    ? Promise.resolve(null)
    : earlyRetrieve.then((r) => {
        if (!r.hits?.length) return null;
        const sel = selectBlocks([r.hits], null);
        if (!sel.blocks.length) return null;
        const at = performance.now();
        return { sel, promise: judgeCase({ situation, structured: null, blocks: sel.blocks }).then((j) => ({ ok: true, j, ms: Math.round(performance.now() - at) }), (e) => ({ ok: false, e })) };
      }).catch(() => null);
  let st;
  let modelDown = false;
  try {
    st = await structureCase(situation);
    endStructure(`업종 후보 ${st.industryCandidates.join(', ') || '미상'} / 빠진 값 ${st.missing.length}개`);
  } catch (e) {
    modelDown = true;
    st = fallbackStructured(situation);
    endStructure('모델 연결 실패: 구조화 없이 검색만 진행', 'error');
  }
  if (myDataPromise) {
    const endMy = begin('mydata');
    const { ev, r, e } = await myDataPromise;
    const evidence = { how: 'autorag-agent', found: [], facts: [], conflicts: [], dropped: 0, failedCount: 0, ms: 0, sessionId: null, note: null };
    if (e || !r) {
      evidence.note = `내 자료 탐색 실패: 입력 문장만 사용 (${String(e?.message || e).slice(0, 120)})`;
      endMy(evidence.note, 'error');
    } else {
      Object.assign(evidence, { found: r.found, failedCount: r.failedCount, ms: r.ms, sessionId: r.sessionId });
      if (!r.found.length) {
        evidence.note = ev.NOT_FOUND_NOTE;
        endMy(`${evidence.note} (원문 대조 실패 ${r.failedCount}개)`);
      } else {
        try {
          const ff = await ev.factsFromFound({ request: situation, found: r.found, structured: st });
          const merged = ev.mergeFacts(st, ff.facts);
          st = merged.structured;
          const seen = new Set();
          evidence.conflicts = [...ff.conflicts, ...merged.conflicts].filter((c) => {
            const k = `${c.type}|${c.field}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
          evidence.facts = ff.facts;
          evidence.dropped = ff.dropped;
          evidence.docs = ff.evidence.docs.map((d) => ({ relPath: d.relPath, name: d.name, kind: d.kind, lineCount: d.lines.length, matchedLines: [...d.allowed].sort((a, b) => a - b) }));
          evidence.note = `내 자료 ${evidence.docs.length}개 파일의 ${r.found.length}줄에서 사실 ${ff.facts.length}개 확인${ff.dropped ? `, 원문 대조 실패 ${ff.dropped}개 버림` : ''}${evidence.conflicts.length ? `, 입력과 다른 값 ${evidence.conflicts.length}개(확인 필요)` : ''}`;
          endMy(`탐색 ${Math.round(r.ms / 1000)}초, ${evidence.note}`);
        } catch (e2) {
          evidence.note = `내 자료 사실 추출 실패: 입력 문장만 사용 (${String(e2?.message || e2).slice(0, 120)})`;
          endMy(evidence.note, 'error');
        }
      }
    }
    result.evidence = evidence;
  } else {
    result.evidence = null;
  }
  result.structured = st;

  // ---- 2. retrieve (two queries + the early one), both editions loaded
  const endRetrieve = begin('retrieve');
  // the user's own words were searched while the model was structuring; the formal query follows.
  // (the model's casual rewrite is searched only when the situation text was too long to send whole)
  const queries = modelDown ? [] : [`${st.industryCandidates.join(' ')} ${st.queries.formal}`.trim(), ...(situation.length > 400 ? [st.queries.casual] : [])];
  const lists = await Promise.all([earlyRetrieve, ...queries.map((q) => retrieve(q, { topK: 10 }))]);
  const allHits = lists.flatMap((l) => l.hits || []);
  const unsearched = lists.flatMap((l) => l.unsearched || []);
  if (!allHits.length) {
    result.status = '검색 실패';
    result.statusReason = unsearched.length
      ? '검색이 실행되지 않은 구간이 있어 근거를 찾지 못했습니다. "근거 없음"이 아니라 검색 실패입니다. 잠시 뒤 다시 시도해 주세요.'
      : `검색 ${lists.length}회가 모두 결과 0건으로 돌아왔습니다(실행되지 않은 구간 보고 없음). 색인·임베딩 연결 문제일 수 있어 "근거 없음"으로 단정하지 않습니다. 다시 시도해 주세요.`;
    result.retrievalDiagnostic = { searches: lists.length, hits: 0, unsearched: unsearched.length };
    endRetrieve(result.status, 'error');
    return finish();
  }
  const { blocks, tables } = selectBlocks(lists.map((l) => l.hits), st);
  endRetrieve(`검색 ${lists.length}회, 후보 표 ${tables.length}개(두 판 포함 파일 ${blocks.length}개)`);

  // ---- 3. edition from dates (code)
  const endEdition = begin('edition');
  const editionBase = editionFromDates({ contractDate: st.contractDate, cancelDate: st.cancelDate, eventDate: st.eventDate });
  result.editionNotice = finalizeNotice(editionBase, null);
  endEdition(editionBase.contractBeforeRevision == null ? '계약일 미상: 현행판 기준' : editionBase.datesUnknown ? '계약일이 개정 전, 해지·예정일 미상: 날짜 확인 필요' : editionBase.straddle ? '계약일이 개정 전, 해지·예정일이 개정 뒤(걸침)' : editionBase.contractBeforeRevision ? '계약일이 개정 전' : '계약일이 개정 뒤: 현행판만');

  // ---- 4. lawcheck (code, time-boxed) ∥ 5. judge (Qwen)
  const endLaw = begin('lawcheck');
  const lawPromise = withTimeout(
    runLawChecks(st, situation, { retrieve, getLine, findQuote, getFile }).catch(() => []),
    15000,
    null,
  ).then(async (lc) => {
    // time-box hit: conditions and anchor lines only, no re-retrieval
    const out = lc ?? (await runLawChecks(st, situation, { getLine, findQuote, getFile }, { research: false }).catch(() => []));
    endLaw(`충족 ${out.filter((x) => x.result === '적용 조건 충족').length} / 정보 부족 ${out.filter((x) => x.result === '정보 부족').length} / 해당 없음 ${out.filter((x) => x.result === '해당 없음').length}`);
    return out;
  });

  const notConsumer = st.counterpartyType === '개인' || st.counterpartyType === '사업자 간';
  let judged = null;
  let judgeError = null;
  const endJudge = begin('judge');
  if (notConsumer) {
    endJudge(`상대방 유형 "${st.counterpartyType}": 판별 생략`);
  } else if (modelDown) {
    judgeError = new Error('model unreachable');
    endJudge('모델 연결 실패', 'error');
  } else {
    try {
      const spec = await speculative;
      const keyOf = (x) => x && (x.current || x.previous);
      let specOut = spec && keyOf(tables[0]) && keyOf(spec.sel.tables[0]) === keyOf(tables[0]) ? await spec.promise : null;
      if (spec && !specOut) spec.promise.catch(() => {});
      if (specOut?.ok) {
        // the early judge ran on the user's text alone (no structured facts were handed to it), so the only
        // thing that can go stale is the table: it must have chosen a row in the final leading table.
        const chosen = getFile(specOut.j.editions?.current?.file)?.relPath ?? getFile(specOut.j.editions?.previous?.file)?.relPath ?? null;
        if (!canReuseSpeculative(spec.sel.tables, chosen, tables)) specOut = null;
      }
      if (specOut?.ok) {
        judged = specOut.j;
        result.judgeMode = 'speculative';
      } else {
        judged = await judgeCase({ situation, structured: st, blocks });
        result.judgeMode = 'after-structure';
      }
      endJudge(`${judged.caseStatus} / 후보 줄 ${judged.rows.length}개${result.judgeMode === 'speculative' ? ' (구조화와 병렬 실행)' : ''}`);
    } catch (e) {
      judgeError = e;
      endJudge('모델 연결 실패', 'error');
    }
  }
  // the law check keeps running; numbers do not wait for it
  lawPromise.then((lc) => {
    result.lawChecks = lc;
  });

  // ---- 6. verify (code)
  const endVerify = begin('verify');
  const v = makeVerifier({ getLine, locateQuote, findQuote, findQuoteUnique, numbersInLine });
  result.discarded = v.discarded;
  const ctx = { st, v, situation, judgeFrame: judged?.frame ?? null };
  const verifiedRows = [];
  const addRow = (relPath, line, extra) => {
    const f = getFile(relPath);
    const text = getLine(relPath, line);
    if (!f || text == null) return;
    const dup = verifiedRows.find((r) => r.relPath === f.relPath && r.line === line);
    if (dup) {
      if (extra.role === 'basis' && extra.force) Object.assign(dup, { verdict: extra.verdict, role: 'basis' });
      return;
    }
    const { force, ...rest } = extra;
    verifiedRows.push({ relPath: f.relPath, line, text, title: f.title, noticeNo: f.noticeNo, effectiveDate: f.effectiveDate, edition: f.edition, badge: badgeOf(f), ...rest });
  };
  let cur = null;
  let prev = null;
  if (judged) {
    cur = resolveEdition('current', judged.editions.current, ctx);
    prev = resolveEdition('previous', judged.editions.previous, ctx);
    if (cur?.hasRow) addRow(cur.row.relPath, cur.row.line, { verdict: '해당', reason: judged.rows.find((r) => r.line === cur.row.line && getFile(r.file)?.relPath === cur.row.relPath)?.reason || '이 사건의 기준 행', role: 'basis', force: true });
    for (const r of judged.rows) {
      if (r.verdict === '비해당') continue;
      const q = v.quote({ relPath: r.file, line: r.line, quote: r.quote });
      if (!q.ok) continue;
      addRow(q.relPath, q.line, { verdict: r.verdict, reason: r.reason, role: getFile(q.relPath)?.edition === 'law' ? 'law' : r.role === 'law' ? 'definition' : r.role });
    }
  }
  endVerify(`통과한 인용 ${verifiedRows.length}개 / 버린 인용 ${v.discarded.quotes}개 / 버린 숫자 ${v.discarded.numbers}개`);

  // ---- 7. settle (code) + final edition notice
  const endSettle = begin('settle');
  let status;
  let statusReason = judged?.statusReason || '';
  if (notConsumer) {
    status = '적용 대상 아님';
    statusReason = st.counterpartyType === '개인' ? '상대방이 사업자가 아닌 개인으로 적혀 있습니다. 소비자분쟁해결기준은 소비자와 사업자 사이의 분쟁에 쓰는 기준이라 이 도구의 대조 대상이 아닙니다.' : '사업·영업 목적의 계약(사업자 간 거래)으로 적혀 있습니다. 소비자분쟁해결기준은 소비자와 사업자 사이의 분쟁에 쓰는 기준이라 이 도구의 대조 대상이 아닙니다.';
  } else if (judgeError) {
    status = '정보·근거 부족';
    statusReason = '모델에 연결하지 못해 행 판별을 하지 못했습니다. 검색된 원문 줄만 보여 드립니다.';
    for (const h of allHits.slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 5)) {
      for (let n = Math.max(3, h.lineStart); n <= h.lineEnd && n < h.lineStart + 2; n++) addRow(h.relPath, n, { verdict: '조건부', reason: '검색 결과(판별 전)', role: 'basis' });
    }
  } else {
    status = judged.caseStatus;
    if (status === '적용 가능' && !cur?.hasRow) {
      status = '정보·근거 부족';
      statusReason = '기준 행의 인용이 원문 대조를 통과하지 못해 금액을 내지 않습니다.' + (statusReason ? ` (판별 메모: ${statusReason})` : '');
    }
  }
  result.toConfirm = judged?.toConfirm || [];

  let differ = null;
  if (cur?.hasRow) {
    const curIsGosi = cur.file.edition === 'current';
    const counterpart = curIsGosi ? counterpartOf(cur.row.relPath) : null;
    if (!counterpart) differ = false; // no previous-edition file: that table did not change
    else {
      if (!prev || !prev.hasRow) {
        // no usable previous-edition row (or the model said noRow, which is not believed unchecked):
        // look for the identical row text in the previous file
        const want = squash(mainColumns(cur.row.text));
        const pf = getFile(counterpart);
        const idx = pf.lines.findIndex((l, i) => i >= 2 && squash(mainColumns(l)) === want);
        if (idx >= 0) {
          const row = { relPath: pf.relPath, line: idx + 1, text: pf.lines[idx] };
          prev = { edition: 'previous', hasRow: true, file: pf, row, brackets: [], calc: cur.calc, settlement: computeCalc(cur.calc, row, { ...ctx, v: makeVerifier({ getLine, locateQuote, findQuote, findQuoteUnique, numbersInLine }) }), pickedBy: 'code-text' };
        } else {
          prev = { edition: 'previous', hasRow: false, why: prev?.why || '직전판 파일에서 같은 문구의 줄을 찾지 못함', row: null, brackets: [], settlement: null, calc: null, file: pf };
        }
      }
      differ = rowsDiffer({ hasRow: true, rowText: cur.row.text, outcome: outcomeOf(cur) }, { hasRow: prev.hasRow, rowText: prev.row?.text, outcome: outcomeOf(prev) });
    }
  }
  result.editionNotice = finalizeNotice(editionBase, differ);
  const needsCheck = result.editionNotice.needsCheck && status === '적용 가능';
  // contract before the revision, cancel/event date not in the text, and the two editions' rules differ:
  // no edition is assumed. Both editions are shown and the dates are asked for.
  const datesOpen = !!editionBase.datesUnknown && differ === true && status === '적용 가능';
  if (!needsCheck && result.editionNotice.needsCheck) result.editionNotice = { ...result.editionNotice }; // notice still shown with the cited rows

  const edEntry = (side, fallbackFile) => {
    const f = side?.file || fallbackFile;
    return {
      edition: side?.edition,
      noticeNo: f?.noticeNo ?? null,
      effectiveDate: f?.effectiveDate ?? null,
      row: side?.row ? { relPath: side.row.relPath, line: side.row.line, text: side.row.text } : null,
      settlement: side?.hasRow ? side.settlement : withhold(cur?.settlement?.frame || '남은 날 구간표', `이 판에는 이 사건에 맞는 줄이 없음${side?.why ? `: ${side.why}` : ''}`, null),
    };
  };

  if (status === '적용 가능') {
    if (needsCheck) {
      result.settlement = null; // no single asserted amount
      result.editionSettlements = [edEntry(cur), edEntry({ ...prev, edition: 'previous' }, getFile(counterpartOf(cur.row.relPath)))];
      if (prev?.hasRow) addRow(prev.row.relPath, prev.row.line, { verdict: '조건부', reason: '직전판(개정 전)의 해당 행. 어느 판을 적용할지 확인 필요', role: 'basis', force: true });
      statusReason = `계약일(${st.contractDate})이 ${REVISION_DATE} 개정 전이고 해지·예정일이 그 뒤이며, 두 판의 해당 행이 다릅니다. 고시에 경과 규정이 보이지 않아 어느 판을 적용할지 단정하지 않고 두 판의 행과 금액을 나란히 보여 드립니다.`;
    } else if (datesOpen) {
      result.settlement = null;
      result.editionSettlements = [edEntry(cur), edEntry({ ...prev, edition: 'previous' }, getFile(counterpartOf(cur.row.relPath)))];
      if (prev?.hasRow) addRow(prev.row.relPath, prev.row.line, { verdict: '조건부', reason: '직전판(개정 전)의 해당 행. 해지·예정일에 따라 적용 판이 달라짐', role: 'basis', force: true });
      statusReason = `계약일(${st.contractDate})이 ${REVISION_DATE} 개정 전인데 해지·취소 통보일과 예정일이 상황문에 없습니다. 두 판의 해당 행이 달라 한 금액을 내지 않고, 날짜 확인을 요청합니다.`;
    } else {
      result.settlement = cur.settlement;
    }
    result.basis = cur?.row ? { relPath: cur.row.relPath, line: cur.row.line, type: cur.file.edition === 'law' ? 'law' : 'gosi' } : null;
    if (result.settlement) result.settlement.basisType = result.basis?.type ?? 'gosi';
  } else if (status === '정보·근거 부족' && judged) {
    for (const sc of judged.scenarios) {
      let settlement = null;
      if (sc.file && sc.line != null) {
        const q = v.quote({ relPath: sc.file, line: sc.line, quote: sc.quote }, { what: '시나리오 인용' });
        if (q.ok && getFile(q.relPath)?.edition !== 'previous') {
          addRow(q.relPath, q.line, { verdict: '조건부', reason: `${sc.label}: ${sc.condition}`, role: getFile(q.relPath)?.edition === 'law' ? 'law' : 'basis' });
          settlement = scenarioSettlement(sc, q, ctx);
        }
      }
      result.scenarios.push({ label: sc.label, condition: sc.condition, settlement });
    }
  }

  // rows: after the revision (or identical rows) only the current edition is cited
  // values the amount is waiting for
  const confirm = new Set(result.toConfirm);
  for (const sx of [result.settlement, ...result.editionSettlements.map((e) => e.settlement), status === '적용 가능' ? cur?.settlement : null]) for (const m of sx?.missingInputs || []) confirm.add(`${m}을(를) 알려 주세요`);
  if (result.editionNotice.confirmDates && status !== '적용 대상 아님') confirm.add(result.editionNotice.confirmDates);
  result.toConfirm = [...confirm];
  let rows = verifiedRows.filter((r) => r.edition !== 'previous' || needsCheck || datesOpen);
  if (status === '적용 대상 아님') rows = [];
  result.rows = rows.map(({ ...r }) => r);
  result.status = status;
  result.statusReason = statusReason;

  // 구간표 나란히 보기 (bracket frame only)
  if (status === '적용 가능' && cur?.hasRow && cur.brackets.length >= 2 && st.daysUntilEvent != null && cur.pickedBy === 'code') {
    const sideOf = (side) => (side?.hasRow && side.brackets?.length ? { relPath: side.file.relPath, noticeNo: side.file.noticeNo, effectiveDate: side.file.effectiveDate, brackets: side.brackets } : null);
    // the previous edition column is shown only for contracts made before the revision
    const showPrev = editionBase.contractBeforeRevision === true;
    result.sideBySide = buildSideBySide({ current: sideOf(cur), previous: showPrev ? sideOf(prev) : null, daysUntilEvent: st.daysUntilEvent, cancelDate: st.cancelDate, eventDate: st.eventDate });
  }
  const s = result.settlement;
  // numbers are final here: hand them out before the message is written
  try {
    onPartial?.({ ...result, ms: Math.round(performance.now() - t0), partial: true });
  } catch {
    /* listener errors are ignored */
  }
  endSettle(
    needsCheck
      ? `적용 판 확인 필요: ${result.editionSettlements.map((e) => `${e.edition === 'current' ? '현행판' : '직전판'} ${e.settlement?.amount ?? '금액 없음'}`).join(' / ')}`
      : s && !s.withheld
        ? `${s.amountLabel} ${s.amount.toLocaleString('ko-KR')}원${s.difference != null ? `, 차이 ${s.difference.toLocaleString('ko-KR')}원` : ''}`
        : status === '적용 가능'
          ? `금액 없음: ${s?.withheldReason || ''}`
          : `${status}: 금액 없음`,
  );

  result.lawChecks = await lawPromise;
  // statute lines from the law check (met items), marked 법령
  if (status !== '적용 대상 아님') {
    for (const lc of result.lawChecks) {
      if (lc.result !== '적용 조건 충족' || !lc.rows?.length) continue;
      const r = lc.rows[0];
      const f = getFile(r.relPath);
      if (!f || result.rows.some((x) => x.relPath === f.relPath && x.line === r.line)) continue;
      result.rows.push({ relPath: f.relPath, line: r.line, text: r.text, title: f.title, noticeNo: f.noticeNo, effectiveDate: f.effectiveDate, edition: f.edition, badge: badgeOf(f), verdict: '조건부', reason: `${lc.item}: ${lc.toConfirm || lc.reason}`, role: 'law' });
    }
  }

  // ---- 8. message (Qwen; verified inputs only)
  const endMessage = begin('message');
  const sFinal = result.settlement;
  const vendorNotWorse = !needsCheck && !datesOpen && sFinal && !sFinal.withheld && sFinal.difference != null && sFinal.difference <= 0;
  if (vendorNotWorse) {
    // nothing to ask the vendor for: its figure is not less favourable to the consumer than the standard
    result.messageNote = sFinal.amountLabel === '기준 위약금' ? `업체 청구액이 기준 위약금(공정위 고시 기준)보다 많지 않아 보낼 메시지를 만들지 않았습니다.` : `업체 제시액이 기준 환급액(공정위 고시 기준)보다 적지 않아 보낼 메시지를 만들지 않았습니다.`;
    endMessage('생략(업체 제시가 기준보다 불리하지 않음)');
  } else if (status === '적용 가능' && result.rows.length) {
    try {
      const m = await writeMessageChecked(result);
      result.message = m.message;
      result.messageMode = m.mode; // 'model' | 'model-retry' | 'template'
      result.messageProblems = m.problems;
      endMessage(m.mode === 'template' ? `모델 문안이 코드 검사에 걸려 고정 문안으로 대체(${m.problems.slice(0, 2).join('; ')})` : m.mode === 'model-retry' ? '코드 검사 후 다시 작성해 통과' : '검증 통과분만으로 작성, 코드 검사 통과');
    } catch (e) {
      result.message = fallbackMessage(result);
      endMessage('모델 연결 실패: 고정 문안으로 대체', 'error');
    }
  } else {
    endMessage('생략(금액·근거를 주장하지 않는 상태)');
  }

  // ---- 9. report (AutoRAG recordReport; no model call)
  const endReport = begin('report');
  result.ms = Math.round(performance.now() - t0);
  try {
    const { saveReport } = await import('./report.js');
    const saved = await withTimeout(saveReport(result), 10000, { ok: false, where: 'timeout' });
    endReport(saved?.ok ? `저장됨: ${saved.where ?? ''}` : `저장 안 됨: ${saved?.where ?? ''}`, saved?.ok ? 'done' : 'error');
  } catch (e) {
    endReport('저장 실패(결과에는 영향 없음)', 'error');
  }
  return finish();
}
