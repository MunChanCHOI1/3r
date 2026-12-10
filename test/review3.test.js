// Regression tests for the review3 findings (scratch/review/review3-out.md), each with the reviewer's input.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verifyFact, verifyFacts, mergeFacts, valueInLine } from '../src/evidence.js';
import { checkMyCitations, insideMyData, isCommonLine } from '../src/mydata.js';

const doc = (id, kind, lines) => ({ id, relPath: id, name: id.split('/').pop(), kind, lines });

test('R1: 계약금 line with "총비용 미정" never gives a total', () => {
  const ev = { docs: [doc('계약서/w.txt', '계약서', ['계약금: 2,000,000원 (일부 납부, 총비용 미정)'])] };
  assert.ok(verifyFact(ev, { field: 'totalCost', value: 2000000, doc: '계약서/w.txt', line: 1, quote: '계약금: 2,000,000원' }).dropped);
  assert.equal(verifyFact(ev, { field: 'deposit', value: 2000000, doc: '계약서/w.txt', line: 1, quote: '계약금: 2,000,000원' }).value, 2000000);
});

test('R1: identification numbers and points are not amounts', () => {
  const ev = { docs: [doc('영수증/p.txt', '영수증·결제내역', ['결제 내역: 승인번호 12345678, 금액 미정', '결제 포인트 10000점'])] };
  assert.ok(verifyFact(ev, { field: 'amountPaid', value: 12345678, doc: '영수증/p.txt', line: 1, quote: '승인번호 12345678' }).dropped);
  assert.ok(verifyFact(ev, { field: 'amountPaid', value: 10000, doc: '영수증/p.txt', line: 2, quote: '결제 포인트 10000점' }).dropped);
  assert.equal(valueInLine('money', 1012345678, '연락처 010-1234-5678', 'amountPaid'), null);
});

test('R1: roles come from the line; demo lines still pass', () => {
  assert.equal(valueInLine('money', 1200000, '결제 금액: 1,200,000원', 'amountPaid'), 1200000);
  assert.equal(valueInLine('money', 1200000, '승인금액: 1,200,000원', 'amountPaid'), 1200000);
  assert.equal(valueInLine('money', 15000000, '총비용: 15,000,000원 (대관료, 연회 300인, 드레스, 촬영 포함)', 'totalCost'), 15000000);
  assert.equal(valueInLine('money', 1500000, '계약금: 1,500,000원 (계약일에 계좌이체로 납부)', 'deposit'), 1500000);
  assert.equal(valueInLine('money', 560000, '여기에 위약금 20%를 공제하면 환불 금액은 560,000원입니다.', 'vendorOffer'), 560000);
  assert.equal(valueInLine('money', 6000000, '총비용 15,000,000원의 40%인 6,000,000원을 위약금으로 안내드립니다.', 'vendorPenaltyClaim'), 6000000);
  // the 40% figure is not the total; a deposit is not a vendor offer
  assert.equal(valueInLine('money', 6000000, '총비용 15,000,000원의 40%인 6,000,000원을 위약금으로 안내드립니다.', 'totalCost'), null);
  assert.equal(valueInLine('money', 1500000, '계약금 1,500,000원은 환불 불가이며 위약금에서 차감합니다.', 'vendorOffer'), null);
  // 0 only as a vendor offer ("환불 불가"), never as a payment or total
  assert.equal(valueInLine('money', 0, '계약금 1,500,000원은 환불 불가', 'amountPaid'), null);
  assert.equal(valueInLine('money', 0, '계약금 1,500,000원은 환불 불가', 'vendorOffer'), 0);
});

test('R1: text facts must be in the line or a fixed category; document text does not reach the queries', () => {
  const ev = { docs: [doc('영수증/r.txt', '영수증·결제내역', ['결제 금액: 1200000원'])] };
  assert.ok(verifyFact(ev, { field: 'industry', value: '내 개인정보 010-1234-5678', doc: '영수증/r.txt', line: 1, quote: '결제 금액: 1200000원' }).dropped);
  const ind = { field: 'industry', value: '헬스장', source: { type: 'evidence', doc: 'a', docName: 'a', kind: '계약서', line: 1 } };
  const { structured } = mergeFacts({ industryCandidates: ['체육시설업'], daySources: {} }, [ind]);
  assert.deepEqual(structured.industryCandidates, ['체육시설업']);
});

test('R2: a citation naming a missing file fails (no search in other files); a common header never passes', () => {
  const r = checkMyCitations([{ file: '존재하지않는_헬스장.txt', quote: '[예시 자료: 가상 인물·가상 업체입니다]' }]);
  assert.equal(r.files.length, 0);
  assert.equal(r.failedCount, 1);
  assert.equal(isCommonLine('[예시 자료: 가상]'), true);
});

test('R2: folder boundary uses realpath and path segments', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
  const mine = path.join(base, 'my-files');
  const sib = path.join(base, 'my-files-backup');
  fs.mkdirSync(mine);
  fs.mkdirSync(sib);
  fs.writeFileSync(path.join(mine, 'a.txt'), 'x');
  fs.writeFileSync(path.join(sib, 'private.txt'), 'x');
  assert.equal(insideMyData(path.join(mine, 'a.txt'), mine), true);
  assert.equal(insideMyData(path.join(mine, '..', 'my-files-backup', 'private.txt'), mine), false);
  assert.equal(insideMyData(path.join(sib, 'private.txt'), mine), false);
  fs.rmSync(base, { recursive: true, force: true });
});

test('R6: request day count vs document dates is a conflict even when the stated count is kept', () => {
  const src = (line) => ({ type: 'evidence', doc: 'c', docName: 'c', kind: '계약서', line });
  const facts = [
    { field: 'startDate', value: '2026-01-01', source: src(1) },
    { field: 'endDate', value: '2026-01-10', source: src(1) },
  ];
  const { conflicts } = mergeFacts({ contractDays: 365, daySources: { contractDays: { type: 'user' } } }, facts);
  assert.ok(conflicts.some((c) => c.field === 'contractDays' && c.situationValue === 365));
});

test('R6: document conflicts are listed against the final chosen value, one per document', () => {
  const ev = {
    docs: [
      doc('카톡/k.txt', '대화 기록', ['결제 금액: 1,000,000원']),
      doc('계약서/c.txt', '계약서', ['결제 금액: 2,000,000원']),
      doc('영수증/r.txt', '영수증·결제내역', ['결제 금액: 3,000,000원']),
    ],
  };
  const f = (d, v) => ({ field: 'amountPaid', value: v, doc: d, line: 1, quote: `결제 금액: ${v.toLocaleString('en-US')}원` });
  const out = verifyFacts(ev, [f('카톡/k.txt', 1000000), f('계약서/c.txt', 2000000), f('영수증/r.txt', 3000000)]);
  assert.equal(out.facts[0].value, 3000000);
  assert.deepEqual(out.conflicts.map((c) => [c.evidenceValue, c.otherValue]).sort(), [[3000000, 1000000], [3000000, 2000000]]);
});

test('R7: JSON parse error message carries no response text', async () => {
  const src = fs.readFileSync(new URL('../src/qwen.js', import.meta.url), 'utf8');
  assert.ok(!/JSON parse failed[^\n]*\$\{e\.message\}/.test(src));
  let msg = '';
  try {
    JSON.parse('{"quote":계좌번호 EXAMPLE-1234}');
  } catch (e) {
    const pos = String(e.message).match(/position\s+(\d+)/i)?.[1];
    msg = `${e.name}${pos ? ` at position ${pos}` : ''}`;
  }
  assert.ok(!msg.includes('계좌'));
});

// ---- R3: calculation form (needs the corpus)
import { loadCorpus, getLine, locateQuote, findQuote, numbersInLine } from '../src/corpus.js';
import { makeVerifier } from '../src/verify.js';
import { computeCalc, ratioAllowedInLine, prorataShape } from '../src/pipeline.js';

const corpus = loadCorpus();
const gymFile = [...corpus.files.keys()].find((k) => k.startsWith('gosi-2025-14/') && k.includes('체육시설'));
const gymLine = corpus.files.get(gymFile).lines.findIndex((l) => /소비자/.test(l.split(' | ')[2] || '') && /개시일 이후/.test(l.split(' | ')[2] || '') && /1\/10|10%/.test(l)) + 1;
const mkCtx = (st, situation = '') => ({
  st: { vendorOffer: null, vendorPenaltyClaim: null, daySources: { elapsedDays: { type: 'user' }, contractDays: { type: 'user' } }, ...st },
  v: makeVerifier({ getLine, locateQuote, findQuote, numbersInLine }),
  situation,
  judgeFrame: null,
});

test('R3: the gym formula shape is read from the cell; model sign and type are ignored', () => {
  const row = { relPath: gymFile, line: gymLine, text: getLine(gymFile, gymLine) };
  assert.deepEqual(prorataShape(row.text), { unit: '일', sign: '-' });
  const st = { amountPaid: 1200000, elapsedDays: 61, contractDays: 365, elapsedDaysAlt: 62 };
  const plus = computeCalc({ type: 'prorata', unit: '일', penaltyRatio: '1/10', penaltyLine: gymLine, penaltySign: '+' }, row, mkCtx(st));
  assert.equal(plus.amount, 879452);
  const full = computeCalc({ type: 'full', base: 'amountPaid', baseName: '이용료', penaltyRatio: '1/10', penaltyLine: gymLine }, row, mkCtx(st));
  assert.notEqual(full.amount, 1200000);
  assert.equal(full.amount, 879452);
});

test('R3: a fixed deduction needs the unit 원 ("15일" is not 15원)', () => {
  const row = { relPath: 'x', line: 1, text: 'a | b | c | ㅇ 전액 환급 | 비고' };
  const r = computeCalc({ type: 'full', base: 'amountPaid', baseName: '낸 금액', deductions: [{ name: '공제', value: 15 }] }, row, mkCtx({ amountPaid: 300000 }, '30만원 냈고 15일 지났어요'));
  assert.equal(r.withheld, true);
  assert.notEqual(r.amount, 299985);
});

test('R3: a ratio from a general note about other types is rejected', () => {
  const ep = [...corpus.files.keys()].find((k) => k.startsWith('gosi-2025-14/') && k.includes('전자지급수단'));
  const text = getLine(ep, 4);
  assert.equal(ratioAllowedInLine('100분의 60', text), null);
  assert.equal(ratioAllowedInLine('100%', text), 'solution');
  const r = computeCalc({ type: 'ratio', mode: 'refund', ratio: '100분의 60', ratioLine: 4, base: 'amountPaid', baseName: '잔액' }, { relPath: ep, line: 4, text }, mkCtx({ amountPaid: 40000 }));
  assert.equal(r.withheld, true);
  assert.notEqual(r.amount, 24000);
  // the gym definition sentence names 위약금, which the 해결기준 formula uses
  assert.equal(ratioAllowedInLine('1/10', getLine(gymFile, gymLine)), 'definition');
});

// ---- R4: scenarios use the code row selection
import { scenarioSettlement } from '../src/pipeline.js';
test('R4: a scenario citing the 40% row on the event day gets no 4,000,000 amount', () => {
  const WED = 'gosi-2025-14/b2-028-예식업.txt';
  const q = { ok: true, relPath: WED, line: 12, text: getLine(WED, 12) };
  const sc = { label: 'A', condition: '당일', file: WED, line: 12, quote: q.text.split(' | ').slice(2, 4).join(' | ').slice(0, 60), calc: { type: 'ratio', mode: 'penalty', ratio: '40%', ratioLine: 12, base: 'totalCost', baseName: '총비용' } };
  const s = scenarioSettlement(sc, q, mkCtx({ totalCost: 10000000, deposit: 1000000, daysUntilEvent: 0 }));
  assert.equal(s.withheld, true);
  assert.notEqual(s.amount, 4000000);
  // 20 days before: the code picks row 12 itself, so the amount stands
  const ok = scenarioSettlement(sc, q, mkCtx({ totalCost: 10000000, deposit: 1000000, daysUntilEvent: 20 }));
  assert.equal(ok.amount, 4000000);
});

// ---- R5: vendor message amount expressions and roles
import { messageProblems, messageRoles, writeMessageChecked } from '../src/message.js';
test('R5: Korean-numeral, KRW and role-swapped amounts are rejected; the honest message passes', async () => {
  const result = { structured: {}, rows: [], settlement: { withheld: false, amount: 879452, vendorOffer: 560000, difference: 319452, amountLabel: '기준 환급액', formulaText: 'f' } };
  const roles = messageRoles(result);
  const facts = '[코드가 계산한 금액] 기준 환급액(공정위 고시 기준) 879,452원 / 업체 제시액 560,000원, 차이 319,452원';
  const tail = '\n※ 권고 기준 적용 결과이며 법률 자문이 아님';
  assert.ok(messageProblems('안녕하세요. 기준 환급액 구백만원을 반환해 주시기 바랍니다. 확인 부탁드립니다.' + tail, facts, roles).length);
  assert.ok(messageProblems('안녕하세요. 기준 환급액 KRW 9000000 을 반환해 주시기 바랍니다. 확인 부탁드립니다.' + tail, facts, roles).length);
  assert.ok(messageProblems('안녕하세요. 기준 환급액(공정위 고시 기준)은 560,000원입니다. 확인 부탁드립니다.' + tail, facts, roles).length);
  assert.deepEqual(messageProblems('안녕하세요. 기준 환급액(공정위 고시 기준)은 879,452원이고 업체 제시액 560,000원과 차이는 319,452원입니다.' + tail, facts, roles), []);
  const chat = async () => '안녕하세요. 기준 환급액 구백만원을 반환해 주시기 바랍니다. 확인 부탁드립니다.' + tail;
  const out = await writeMessageChecked(result, { chat });
  assert.equal(out.mode, 'template');
});

// Found by the dev rerun 4-dev-3: rows that say "계약금 환급" (no 전액) were withheld.
test('R7: a full-refund clause without the word 전액 is accepted; a ratio-only cell is not', async () => {
  const { getLine: gl } = await import('../src/corpus.js');
  const WED9 = { relPath: 'gosi-2025-14/b2-028-예식업.txt', line: 9 };
  const wed = computeCalc({ type: 'full', base: 'deposit', baseName: '계약금', deductions: [] }, { ...WED9, text: gl(WED9.relPath, 9) }, mkCtx({ deposit: 1500000, amountPaid: 1500000 }));
  assert.equal(wed.amount, 1500000);
  const RAIL = { relPath: 'gosi-2025-14/b2-033-운수업.txt', line: 27 };
  const rail = computeCalc({ type: 'full', base: 'amountPaid', baseName: '영수액', deductions: [] }, { ...RAIL, text: gl(RAIL.relPath, 27) }, mkCtx({ amountPaid: 59800 }));
  assert.equal(rail.amount, 59800);
  assert.match(rail.altNote || '', /공제 비율/);
  const W12 = { relPath: 'gosi-2025-14/b2-028-예식업.txt', line: 12 };
  const pen = computeCalc({ type: 'full', base: 'totalCost', baseName: '총비용', deductions: [] }, { ...W12, text: gl(W12.relPath, 12) }, mkCtx({ totalCost: 10000000 }));
  assert.equal(pen.withheld, true);
});

// Owner feedback 15:20: vendor-fault rows and the per-day deduction row.
test('R8: vendor at fault gets deposit + compensation, labelled 기준 받을 금액', async () => {
  const { getLine: gl } = await import('../src/corpus.js');
  const R = { relPath: 'gosi-2025-14/b2-028-예식업.txt', line: 6 };
  const calc = { type: 'ratio', mode: 'penalty', ratio: '70%', ratioLine: 6, base: 'totalCost', baseName: '총비용' };
  const r = computeCalc(calc, { ...R, text: gl(R.relPath, 6) }, mkCtx({ faultSide: '사업자', totalCost: 18700000, deposit: 1500000, amountPaid: 1500000, vendorOffer: 3000000 }));
  assert.equal(r.amount, 14590000);
  assert.equal(r.amountLabel, '기준 받을 금액');
  assert.equal(r.difference, 11590000);
  const noDep = computeCalc(calc, { ...R, text: gl(R.relPath, 6) }, mkCtx({ faultSide: '사업자', totalCost: 18700000, deposit: null, amountPaid: 1500000 }));
  assert.equal(noDep.withheld, true);
  // consumer-fault row keeps the penalty reading
  const c12 = computeCalc({ ...calc, ratio: '40%', ratioLine: 12 }, { relPath: R.relPath, line: 12, text: gl(R.relPath, 12) }, mkCtx({ faultSide: '소비자', totalCost: 10000000, deposit: 1000000, amountPaid: 1000000 }));
  assert.equal(c12.amountLabel, '기준 위약금');
  assert.equal(c12.amount, 4000000);
});

test('R8: daily-rate deduction needs the formula in the line and both numbers in the request', async () => {
  const { getLine: gl, loadCorpus: lc } = await import('../src/corpus.js');
  const f = [...lc().files.keys()].find((k) => k.startsWith('gosi-2025-14/b2-041'));
  const row = { relPath: f, line: 12, text: gl(f, 12) };
  const sit = '한 달 이용권 150,000원 끊었어요. 9일 쓰고 그만뒀어요. 입구에 1일권 12,000원이라고 적혀 있어요';
  const ok = computeCalc({ type: 'dailyDeduct', dailyRate: 12000, usedDays: 9 }, row, mkCtx({ amountPaid: 150000 }, sit));
  assert.equal(ok.amount, 42000);
  assert.equal(computeCalc({ type: 'dailyDeduct', dailyRate: 10000, usedDays: 9 }, row, mkCtx({ amountPaid: 150000 }, sit)).withheld, true);
  assert.equal(computeCalc({ type: 'dailyDeduct', dailyRate: 12000, usedDays: 9 }, { relPath: f, line: 11, text: gl(f, 11) }, mkCtx({ amountPaid: 150000 }, sit)).withheld, true);
});
