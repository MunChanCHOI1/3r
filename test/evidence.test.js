import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyFact, verifyFacts, mergeFacts, situationConflicts, docsFromFound, valueInLine, locateInDoc } from '../src/evidence.js';
import { normalizeStructured } from '../src/structure.js';
import { settleProrata } from '../src/settle.js';

const doc = (id, kind, lines, allowed) => ({ id, relPath: id, name: id.split('/').pop(), kind, lines, allowed: allowed ? new Set(allowed) : undefined });
const EV = {
  docs: [
    doc('영수증/r.txt', '영수증·결제내역', ['[예시]', '가맹점명: 예시피트니스', '거래일시: 2026-03-01 14:32', '승인금액: 1,200,000원', '품명: 헬스 1년 회원권']),
    doc('계약서/c.txt', '계약서', ['[예시]', '이용 기간: 2026-03-01 ~ 2027-02-28 (365일)', '결제 금액: 1,180,000원', '제8조(위약금) 결제 금액의 20%를 위약금으로 공제한다.'], [2, 3, 4]),
  ],
};

test('genuine amount, date and day count pass on their own line', () => {
  const a = verifyFact(EV, { field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 4, quote: '승인금액: 1,200,000원' });
  assert.equal(a.value, 1200000);
  assert.deepEqual([a.source.type, a.source.line, a.source.docName], ['evidence', 4, 'r.txt']);
  assert.equal(verifyFact(EV, { field: 'startDate', value: '2026-03-01', doc: '계약서/c.txt', line: 2, quote: '2026-03-01 ~ 2027-02-28' }).value, '2026-03-01');
  assert.equal(verifyFact(EV, { field: 'contractDays', value: 365, doc: '계약서/c.txt', line: 2, quote: '(365일)' }).value, 365);
  // line off by one is located within ±1
  assert.equal(verifyFact(EV, { field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 5, quote: '1,200,000원' }).source.line, 4);
});

test('fabricated number fails; a number present only in another line fails', () => {
  assert.ok(verifyFact(EV, { field: 'amountPaid', value: 1300000, doc: '영수증/r.txt', line: 4, quote: '승인금액: 1,200,000원' }).dropped);
  // quote is on line 2 (the date), the amount is only on line 4
  assert.ok(verifyFact(EV, { field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 3, quote: '거래일시: 2026-03-01' }).dropped);
  // quote not in the file
  assert.ok(verifyFact(EV, { field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 4, quote: '결제금액 1,200,000원 현금' }).dropped);
  // day count without the unit 일 is not a day count
  assert.equal(valueInLine('days', 61, '회원번호 61번'), null);
  // a date the line does not write (relative-date conversion) fails
  assert.ok(verifyFact(EV, { field: 'cancelDate', value: '2026-05-01', doc: '계약서/c.txt', line: 2, quote: '이용 기간' }).dropped);
});

test('only lines that the explorer found may give a value', () => {
  const ev = { docs: [doc('계약서/c.txt', '계약서', EV.docs[1].lines, [4])] };
  assert.ok(verifyFact(ev, { field: 'amountPaid', value: 1180000, doc: '계약서/c.txt', line: 3, quote: '1,180,000원' }).dropped);
});

test('locateInDoc matches one line only', () => {
  const d = doc('x', '기타', ['결제 금액:', '1,200,000원']);
  assert.equal(locateInDoc(d, '결제 금액: 1,200,000원', 1), null);
  assert.equal(locateInDoc(d, '1,200,000원', 1), 2);
});

test('documents that disagree: the receipt wins and the conflict is recorded', () => {
  const r = verifyFacts(EV, [
    { field: 'amountPaid', value: 1180000, doc: '계약서/c.txt', line: 3, quote: '1,180,000원' },
    { field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 4, quote: '1,200,000원' },
  ]);
  assert.equal(r.facts[0].value, 1200000);
  assert.equal(r.conflicts[0].type, '자료 간 다름');
});

test('mergeFacts: document values with evidence sources, request values keep user source, days re-derived', () => {
  const st = normalizeStructured({ industryCandidates: ['헬스장'], vendorOffer: 560000, amountPaid: 1180000 }, '헬스장 1년권 118만 원 냈는데 업체가 56만 원만 돌려준대요.');
  assert.equal(st.amountPaid, 1180000);
  const facts = verifyFacts(EV, [
    { field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 4, quote: '1,200,000원' },
    { field: 'startDate', value: '2026-03-01', doc: '계약서/c.txt', line: 2, quote: '2026-03-01' },
    { field: 'endDate', value: '2027-02-28', doc: '계약서/c.txt', line: 2, quote: '2027-02-28' },
  ]).facts;
  facts.push({ field: 'cancelDate', value: '2026-05-01', unit: 'date', source: { type: 'evidence', doc: '카카오톡/k.txt', relPath: '카카오톡/k.txt', docName: 'k.txt', kind: '대화 기록', line: 10, text: '2026년 5월 1일자로 해지' } });
  const m = mergeFacts(st, facts);
  assert.equal(m.structured.amountPaid, 1200000);
  assert.deepEqual(m.sources.amountPaid, { type: 'evidence', doc: '영수증/r.txt', relPath: '영수증/r.txt', docName: 'r.txt', kind: '영수증·결제내역', line: 4 });
  assert.equal(m.sources.vendorOffer.type, 'user');
  assert.equal(m.structured.contractDays, 365);
  assert.equal(m.structured.elapsedDays, 61);
  assert.equal(m.structured.daySources.elapsedDays.type, 'derived');
  assert.deepEqual(m.structured.daySources.elapsedDays.evidence.map((e) => e.line), [2, 10]);
  // the request said 118만 원, the receipt says 1,200,000원: recorded, not silently resolved
  assert.equal(m.conflicts.length, 1);
  assert.deepEqual([m.conflicts[0].field, m.conflicts[0].situationValue, m.conflicts[0].evidenceValue], ['amountPaid', 1180000, 1200000]);
  assert.match(m.conflicts[0].note, /내 자료와 입력이 다름/);
  // the evidence source is accepted by settle (amount computed, not withheld)
  const s = settleProrata({ base: 1200000, used: 61, total: 365, penaltyRatio: '1/10', sources: { base: m.sources.amountPaid, used: m.structured.daySources.elapsedDays, total: m.structured.daySources.contractDays, penaltyRatio: { type: 'line', relPath: 'x', line: 10 } } });
  assert.equal(s.withheld, false);
  assert.equal(s.amount, 879452);
});

test('no conflict when values agree; structured input is not mutated', () => {
  const st = { amountPaid: 1200000, daySources: {} };
  const facts = verifyFacts(EV, [{ field: 'amountPaid', value: 1200000, doc: '영수증/r.txt', line: 4, quote: '1,200,000원' }]).facts;
  assert.equal(situationConflicts(st, facts).length, 0);
  mergeFacts(st, facts);
  assert.equal(st.evidenceSources, undefined);
});

test('docsFromFound keeps only lines whose text matches the file', () => {
  const ev = docsFromFound([
    { relPath: '계약서/2026-03-01_예시피트니스_회원가입계약서.txt', name: 'c', kind: '계약서', line: 8, text: '결제 금액: 1,200,000원' },
    { relPath: '계약서/2026-03-01_예시피트니스_회원가입계약서.txt', name: 'c', kind: '계약서', line: 9, text: '지어낸 줄' },
  ]);
  assert.equal(ev.docs.length, 1);
  assert.deepEqual([...ev.docs[0].allowed], [8]);
});
