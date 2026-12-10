// Regression tests for the cross-review findings on 5d90f85 (scratch/review/review2-out.md).
// Pure code: the "model output" is injected, nothing touches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCorpus, getLine, locateQuote, findQuote, numbersInLine } from '../src/corpus.js';
import { ratioInText, parseDayCondition, deriveBrackets, bracketsContaining } from '../src/settle.js';
import { makeVerifier } from '../src/verify.js';
import { computeCalc, resolveEdition, canReuseSpeculative } from '../src/pipeline.js';
import { normalizeStructured, userUnits } from '../src/structure.js';
import { normalizeJudge, toInt } from '../src/judge.js';
import { messageProblems, messageFacts, writeMessageChecked, DISCLAIMER } from '../src/message.js';
import { editionFromDates, finalizeNotice, rowsDiffer } from '../src/edition.js';
import { evaluateLawItems } from '../src/lawcheck.js';

loadCorpus();
const WED = 'gosi-2025-14/b2-028-예식업.txt';
const WED_PREV = 'gosi-2024-32/b2-028-예식업.txt';
const GYM = 'gosi-2025-14/b2-016-체육시설업.txt';
const corpus = loadCorpus();
const gymFile = [...corpus.files.keys()].find((k) => k.startsWith('gosi-2025-14/') && k.includes('체육시설'));
const gymLine = corpus.files.get(gymFile).lines.findIndex((l) => /소비자/.test(l.split(' | ')[2] || '') && /개시일 이후/.test(l.split(' | ')[2] || '') && /1\/10|10%/.test(l)) + 1;

const mkCtx = (st, judgeFrame = null, situation = '') => ({
  st: { vendorOffer: null, vendorPenaltyClaim: null, daySources: { elapsedDays: { type: 'user' }, contractDays: { type: 'user' } }, ...st },
  v: makeVerifier({ getLine, locateQuote, findQuote, numbersInLine }),
  situation,
  judgeFrame,
});
const wedRow = (n) => ({ relPath: WED, line: n, text: getLine(WED, n) });
const pen = (ratio, line) => ({ type: 'ratio', mode: 'penalty', ratio, ratioLine: line, base: 'totalCost', baseName: '총비용' });
const quoteOf = (rel, n) => getLine(rel, n).split(' | ').slice(2, 4).join(' | ').slice(0, 60);

test('A: ratios are matched as whole numbers', () => {
  assert.ok(!ratioInText('9%', '구매액의 100분의 90 반환'));
  assert.ok(ratioInText('90%', '구매액의 100분의 90 반환'));
  assert.ok(!ratioInText('1/10', '위약금은 1/100'));
  assert.ok(!ratioInText('1/10', '위약금은 11/10'));
  assert.ok(ratioInText('1/10', '이용료의 1/10에 해당'));
  assert.ok(!ratioInText('4%', '총비용의 40% 배상'));
  assert.ok(!ratioInText('0%', '100분의 90'));
  assert.ok(ratioInText('40/100', '총비용의 40% 배상'));
});

test('B: a ratio cited from another bracket row is rejected (ratioLine 13 with basis line 12)', () => {
  assert.match(getLine(WED, 12), /40%/);
  assert.match(getLine(WED, 13), /50%/);
  const ctx = mkCtx({ totalCost: 10000000, deposit: 1000000 }, '남은 날 구간표');
  const bad = computeCalc(pen('50%', 13), wedRow(12), ctx);
  assert.equal(bad.withheld, true);
  assert.equal(bad.amount, null);
  assert.ok(ctx.v.discarded.numbers >= 1);
  const good = computeCalc(pen('40%', 12), wedRow(12), mkCtx({ totalCost: 10000000, deposit: 1000000 }, '남은 날 구간표'));
  assert.equal(good.amount, 4000000);
});

test('C: day bounds are read from the condition text', () => {
  assert.deepEqual(parseDayCondition('예식예정일로부터 29일전 이후(29~당일) 계약해제 통보 시'), { far: 29, near: 0, kind: 'range' });
  assert.deepEqual(parseDayCondition('예식일로부터 29일전 이후(29~10) 통보'), { far: 29, near: 10, kind: 'range' });
  assert.deepEqual(parseDayCondition('예식일로부터 9일전 이후(9~1) 통보'), { far: 9, near: 1, kind: 'range' });
  assert.deepEqual(parseDayCondition('예식 당일'), { far: 0, near: 0, kind: 'day' });
  assert.deepEqual(parseDayCondition('예식일예정일로부터 150일전까지(∼150) 계약해제 통보 시'), { far: null, near: 150, kind: 'range' });
  assert.deepEqual(parseDayCondition('여행개시 8일전까지( 9∼ 8) 통보 시'), { far: 9, near: 8, kind: 'range' });
  assert.deepEqual(parseDayCondition('입소예정일 전 10일 ∼ 20일'), { far: 20, near: 10, kind: 'range' });
  assert.equal(parseDayCondition('사용예정일 7일 전까지 취소').kind, 'until');
  assert.equal(parseDayCondition('사용예정일로부터 7일전 이후에 계약을 해제한 경우').kind, 'from');
  assert.deepEqual(parseDayCondition('사용예정일 1일 전까지 또는 사용예정일 당일 취소'), { far: null, near: 0, kind: 'until' });
  assert.equal(parseDayCondition('출발 1일 전부터 출발시각 이전까지').kind, 'from');
  assert.equal(parseDayCondition('출발 3일전 또는 2일전 취소'), null); // two conditions: not read
  assert.equal(parseDayCondition('계약 후 24시간 이내 취소'), null);
  // "N일 전까지" rows take the far bound from the next sibling
  const rows = ['사용예정일 10일 전까지 취소', '사용예정일 7일 전까지 취소', '사용예정일 5일 전까지 취소', '사용예정 당일 취소'].map((c, i) => ({ line: 10 + i, text: `a | b | 소비자 > ${c} | 해결 | 비고` }));
  const d = deriveBrackets(rows);
  assert.equal(d.ok, true);
  assert.deepEqual(d.brackets.map((b) => [b.fromDay, b.toDay]), [[null, 10], [9, 7], [6, 5], [0, 0]]);
  const d2 = deriveBrackets(['사용예정일 3일 전까지 취소', '사용예정일 1일 전까지 또는 사용예정일 당일 취소'].map((c, i) => ({ line: 20 + i, text: `a | b | 소비자 > ${c} | 해결 | 비고` })));
  assert.deepEqual(d2.brackets.map((b) => [b.fromDay, b.toDay]), [[null, 3], [2, 0]]);
  assert.equal(bracketsContaining(d.brackets, 8)[0].line, 11);
  assert.equal(bracketsContaining(d.brackets, 3).length, 0); // 4~1일: no line says so -> withhold
});

test('C: no fallback to the model row (brackets [], [29,0,"40%"], [40,10,"40%"], days missing)', () => {
  const je = (brackets) => normalizeJudge({ caseStatus: '적용 가능', frame: '남은 날 구간표', editions: { current: { file: WED, line: 12, quote: quoteOf(WED, 12), calc: pen('40%', 12), bracketBase: 'totalCost', brackets } } }).editions.current;
  const money = { totalCost: 10000000, deposit: 1000000 };
  // 예식 당일, model brackets [] and row 12 / 40%: must not become 4,000,000
  let r = resolveEdition('current', je([]), mkCtx({ ...money, daysUntilEvent: 0 }, '남은 날 구간표'));
  assert.equal(r.row.line, 14);
  assert.equal(r.settlement.withheld, true);
  // days missing: nothing is computed
  r = resolveEdition('current', je([]), mkCtx({ ...money, daysUntilEvent: null }, '남은 날 구간표'));
  assert.equal(r.settlement.withheld, true);
  assert.ok(r.settlement.missingInputs.length);
  // model claims row 12 covers 29..0
  r = resolveEdition('current', je([[12, 29, 0, '40%', 'penalty']]), mkCtx({ ...money, daysUntilEvent: 0 }, '남은 날 구간표'));
  assert.equal(r.settlement.withheld, true);
  assert.notEqual(r.settlement.amount, 4000000);
  // model claims row 12 covers 40..10; 35 days before is row 11 (59~30)
  r = resolveEdition('current', je([[12, 40, 10, '40%', 'penalty']]), mkCtx({ ...money, daysUntilEvent: 35 }, '남은 날 구간표'));
  assert.equal(r.row.line, 11);
  assert.equal(r.settlement.withheld, true);
  // the honest case still works: 20 days before -> row 12, 40%
  r = resolveEdition('current', je([[11, 59, 30, '20%', 'penalty'], [12, 29, 10, '40%', 'penalty'], [13, 9, 1, '50%', 'penalty'], [14, 0, 0, '70%', 'penalty']]), mkCtx({ ...money, daysUntilEvent: 20 }, '남은 날 구간표'));
  assert.equal(r.pickedBy, 'code');
  assert.equal(r.row.line, 12);
  assert.equal(r.settlement.amount, 4000000);
  // and the day itself picks the 당일 row with its own ratio
  r = resolveEdition('current', je([[12, 29, 10, '40%', 'penalty'], [14, 0, 0, '70%', 'penalty']]), mkCtx({ ...money, daysUntilEvent: 0 }, '남은 날 구간표'));
  assert.equal(r.row.line, 14);
  assert.equal(r.settlement.amount, 7000000);
});

test('D: type and penalty sign must agree with the cited line', () => {
  assert.ok(gymLine > 2, 'gym consumer row found');
  const row = { relPath: gymFile, line: gymLine, text: getLine(gymFile, gymLine) };
  const st = { amountPaid: 1200000, elapsedDays: 61, contractDays: 365, elapsedDaysAlt: 62 };
  const ok = computeCalc({ type: 'prorata', unit: '일', penaltyRatio: '1/10', penaltyLine: gymLine, penaltySign: '-' }, row, mkCtx(st));
  assert.equal(ok.amount, 879452);
  const noPenalty = computeCalc({ type: 'prorata', unit: '일', penaltyRatio: null, penaltyLine: null, penaltySign: '0' }, row, mkCtx(st));
  assert.equal(noPenalty.withheld, true);
  const zero = computeCalc({ type: 'zero' }, row, mkCtx(st));
  assert.equal(zero.withheld, true);
  const full = computeCalc({ type: 'full', base: 'totalCost', baseName: '총비용', deductions: [] }, wedRow(12), mkCtx({ totalCost: 10000000 }));
  assert.equal(full.withheld, true);
});

test('E: 총비용 is never replaced by the amount paid', () => {
  const r = computeCalc(pen('40%', 12), wedRow(12), mkCtx({ amountPaid: 2000000, totalCost: null, deposit: null }));
  assert.equal(r.withheld, true);
  assert.equal(r.amount, null);
  assert.deepEqual(r.missingInputs, ['계약 총액(총비용)']);
  const dep = computeCalc({ type: 'full', base: 'deposit', baseName: '계약금', deductions: [] }, wedRow(9), mkCtx({ amountPaid: 2000000, deposit: null }));
  assert.equal(dep.withheld, true);
});

test('F: structured numbers and dates need their unit in the text', () => {
  let s = normalizeStructured({ amountPaid: 10, statedElapsedDays: 120, vendorOffer: 0 }, '10일 이용, 120만원 결제');
  assert.equal(s.amountPaid, null);
  assert.equal(s.elapsedDays, null);
  assert.equal(s.vendorOffer, null); // 0 is not accepted unconditionally
  assert.ok(s.missing.includes('결제 금액'));
  s = normalizeStructured({ amountPaid: 1200000, statedElapsedDays: 10, vendorOffer: 0 }, '10일 이용, 120만원 결제. 업체는 환불 불가라고 함');
  assert.equal(s.amountPaid, 1200000);
  assert.equal(s.elapsedDays, 10);
  assert.equal(s.vendorOffer, 0);
  // dates the model made up
  s = normalizeStructured({ amountPaid: 1200000, startDate: '2026-01-01', endDate: '2026-01-10', cancelDate: '2026-01-02' }, '헬스장 120만원 결제. 날짜 모름');
  assert.equal(s.startDate, null);
  assert.equal(s.cancelDate, null);
  assert.equal(s.elapsedDays, null);
  assert.ok(s.missing.includes('해지·취소 통보일'));
  // relative expressions are not turned into dates
  s = normalizeStructured({ contractDate: '2026-03-01', eventDate: '2026-05-01' }, '2026년 3월 1일에 계약했고 예식은 두 달 뒤입니다');
  assert.equal(s.contractDate, '2026-03-01');
  assert.equal(s.eventDate, null);
  assert.ok(s.missing.includes('예정일'));
  const u = userUnits('2026년 3월 1일에 120만 원 결제(2026-03-01~2027-02-28, 365일), 5월 1일 해지, 12개월 할부, 20회 중 7회');
  assert.deepEqual([...u.dates].sort(), ['2026-03-01', '2027-02-28']); // two years written: "5월 1일" gets none
  assert.deepEqual([...userUnits('2026년 3월 1일 계약, 5월 1일 해지').dates].sort(), ['2026-03-01', '2026-05-01']);
  assert.deepEqual([...u.days], [365]);
  assert.ok(u.amounts.has(1200000) && !u.amounts.has(365));
  assert.ok(u.months.has(12) && u.counts.has(20) && u.counts.has(7));
});

test('G: line numbers and amounts are clean integers', () => {
  assert.equal(toInt('1.2'), null);
  assert.equal(toInt(1.5), null);
  assert.equal(toInt('12행'), null);
  assert.equal(toInt('12'), 12);
  assert.equal(toInt('1,200,000'), 1200000);
  const j = normalizeJudge({ editions: { current: { file: WED, line: '1.2', quote: 'x' } }, rows: [{ file: WED, line: '1.2', quote: 'x' }, { file: WED, line: 12, quote: 'x' }] });
  assert.equal(j.editions.current, null);
  assert.equal(j.rows.length, 1);
  const c = normalizeJudge({ editions: { current: { file: WED, line: 12, quote: 'x', calc: { type: 'full', base: 'amountPaid', deductions: [{ name: '공제', value: '1.5' }] } } } }).editions.current.calc;
  assert.equal(c.deductions[0].value, null);
});

const verified = () => ({
  structured: { industryCandidates: ['체육시설업'], contractDate: '2026-03-01', cancelDate: '2026-05-01', vendorClaim: '미상' },
  rows: [{ relPath: gymFile, line: gymLine, text: getLine(gymFile, gymLine), title: '소비자분쟁해결기준', noticeNo: '제2025-14호', effectiveDate: '2025-12-18', role: 'basis' }],
  editionNotice: { needsCheck: false },
  settlement: { amountLabel: '기준 환급액', amount: 879452, formulaText: '1,200,000 − 1,200,000 × 61/365 − 120,000', amountAlt: null, vendorOffer: 560000, difference: 319452, withheld: false, basisType: 'gosi' },
  basis: { relPath: gymFile, line: gymLine, type: 'gosi' },
  lawChecks: [],
});

test('H: the vendor message is checked in code, retried once, then replaced by the template', async () => {
  const result = verified();
  const facts = messageFacts(result);
  assert.match(facts, /기준 환급액\(공정위 고시 기준\) 879,452원/);
  const bad = '확정적으로 999999999원을 반환하세요. 환불保証입니다.';
  const problems = messageProblems(bad, facts);
  assert.ok(problems.some((p) => p.includes('999,999,999')));
  assert.ok(problems.some((p) => p.includes('확정적으로')));
  assert.ok(problems.some((p) => p.includes('保')));
  assert.ok(messageProblems('위약금은 35%이고 2026년 6월 9일까지 주세요. 이는 사실에 근거한 요청입니다.', facts).length >= 2);
  const good = '안녕하세요. 2026년 5월 1일에 해지를 통보했습니다. 기준 환급액(공정위 고시 기준)은 879,452원이고 제시하신 56만 원과 319,452원 차이가 납니다. 확인 부탁드립니다.';
  assert.deepEqual(messageProblems(good, facts), []);
  let calls = 0;
  let m = await writeMessageChecked(result, { chat: async () => (calls++, bad) });
  assert.equal(calls, 2);
  assert.equal(m.mode, 'template');
  assert.ok(!m.message.includes('999999999') && !/[一-鿿]/.test(m.message));
  assert.ok(m.message.includes('879,452원') && m.message.endsWith(`※ ${DISCLAIMER}`));
  assert.deepEqual(messageProblems(m.message, facts), []);
  calls = 0;
  m = await writeMessageChecked(result, { chat: async () => (calls++ ? good : bad) });
  assert.equal(m.mode, 'model-retry');
  m = await writeMessageChecked(result, { chat: async () => { throw new Error('offline'); } });
  assert.equal(m.mode, 'template');
});

test('H: statute rows are labelled 법령상 반환 기준, not 공정위 고시 기준', () => {
  const result = verified();
  result.basis.type = 'law';
  result.settlement = { ...result.settlement, amount: 300000, formulaText: '300,000 (전액)', vendorOffer: null, difference: null, basisType: 'law' };
  const facts = messageFacts(result);
  assert.match(facts, /법령상 반환 기준 300,000원/);
  assert.ok(!/\[코드가 계산한 금액\][^\n]*공정위 고시 기준/.test(facts));
});

test('I: unknown cancel/event dates are not replaced by today', () => {
  const e = editionFromDates({ contractDate: '2025-10-01', cancelDate: null, eventDate: null });
  assert.equal(e.contractBeforeRevision, true);
  assert.equal(e.straddle, false);
  assert.equal(e.datesUnknown, true);
  const n = finalizeNotice(e, true);
  assert.equal(n.needsCheck, false);
  assert.equal(n.label, null);
  assert.match(n.confirmDates, /확인해 주세요/);
  assert.equal(finalizeNotice(editionFromDates({ contractDate: '2025-10-01', cancelDate: '2026-01-05' }), true).confirmDates, null);
});

test('I: rowsDiffer compares the rule, not a computed amount', () => {
  const c = { hasRow: true, rowText: 'A | B | 29~10 | 40% 배상 | n', outcome: { type: 'ratio', ratio: '40%', mode: 'penalty' } };
  const p = { hasRow: true, rowText: 'A | B | 29~당일 | 35% 배상 | n', outcome: { type: 'ratio', ratio: '35%', mode: 'penalty' } };
  assert.equal(rowsDiffer(c, p), true); // even when both amounts would round to 0 on a base of 1 won
  // identical row text: the rule is the same whatever calc the model attached to each edition
  assert.equal(rowsDiffer(c, { ...c, outcome: null }), false);
  assert.equal(rowsDiffer(c, { ...c, outcome: { type: 'zero' } }), false);
  // wording changed, ratio rule did not ("90%" vs "100분의 90" are normalised by the caller)
  assert.equal(rowsDiffer({ ...c, outcome: { type: 'ratio', ratio: '90/100', mode: 'refund' } }, { ...p, outcome: { type: 'ratio', ratio: '90/100', mode: 'refund' } }), false);
  // 전액 환급 rows whose text differs (one adds a deduction clause): no ratio proves them equal -> differ
  assert.equal(rowsDiffer({ ...c, outcome: { type: 'full', ratio: null, mode: null } }, { ...p, outcome: { type: 'full', ratio: null, mode: null } }), true);
});

test('J: the early judge is reused only for the table it actually chose', () => {
  const gym = { current: gymFile, previous: null };
  const wed = { current: WED, previous: WED_PREV };
  assert.equal(canReuseSpeculative([gym, wed], gymFile, [wed, gym]), false); // final lead is another table
  assert.equal(canReuseSpeculative([wed, gym], gymFile, [wed, gym]), false); // chose a row outside the lead table
  assert.equal(canReuseSpeculative([wed, gym], null, [wed, gym]), false);
  assert.equal(canReuseSpeculative([wed, gym], WED, [wed]), true);
  assert.equal(canReuseSpeculative([wed], WED_PREV, [wed]), true);
});

test('K: 할부 is a payment method, not a channel', () => {
  const item = (st, text) => evaluateLawItems(st, text).find((x) => x.item === '전자상거래법 청약철회');
  const st = { paymentMethod: '할부', contractDate: '2026-12-01', cancelDate: '2026-12-03', industryCandidates: [] };
  assert.equal(item(st, '매장 현장에서 3개월 할부 결제').result, '해당 없음');
  assert.equal(item(st, '3개월 할부로 결제했습니다').result, '정보 부족');
  assert.equal(item(st, '온라인 쇼핑몰에서 3개월 할부로 결제했습니다').result, '적용 조건 충족');
  assert.equal(item({ ...st, paymentMethod: '온라인' }, '결제했습니다').result, '적용 조건 충족');
});
