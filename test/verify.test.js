import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVerifier, userNumbers, isUserNumber } from '../src/verify.js';
import { getLine } from '../src/corpus.js';

const GYM = 'gosi-2025-14/b2-042-체육시설업-레저용역업-할인회원권업.txt';
const WED = 'gosi-2025-14/b2-028-예식업.txt';
const WED_OLD = 'gosi-2024-32/b2-028-예식업.txt';

test('quote must be at the stated line ±1', () => {
  const v = makeVerifier();
  assert.ok(getLine(GYM, 10));
  const ok = v.quote({ relPath: GYM, line: 10, quote: '반환금액=[이용료-(이용료×이미 경과한 기간(일수)/계약상 이용 기간(일수))] - 위약금' });
  assert.equal(ok.ok, true);
  assert.equal(ok.line, 10);
  const near = v.quote({ relPath: WED, line: 11, quote: '예식일로부터 29일전 이후(29~10) 통보' });
  assert.equal(near.ok, true);
  assert.equal(near.line, 12);
  const far = v.quote({ relPath: WED, line: 3, quote: '예식일로부터 29일전 이후(29~10) 통보' });
  assert.equal(far.ok, false);
  const fake = v.quote({ relPath: GYM, line: 10, quote: '위약금은 이용료의 20%로 한다는 문장' });
  assert.equal(fake.ok, false);
  assert.equal(v.discarded.quotes, 2);
});

test('numbers must literally appear in the cited line', () => {
  const v = makeVerifier();
  assert.deepEqual(v.ratio('1/10', GYM, 10), { type: 'line', relPath: GYM, line: 10 });
  assert.equal(v.ratio('20%', GYM, 10), null);
  assert.ok(v.ratio('40%', WED, 12));
  assert.equal(v.ratio('35%', WED, 12), null);
  assert.ok(v.ratio('35%', WED_OLD, 10));
  assert.ok(v.integers([29, 10], WED, 12));
  assert.ok(!v.integers([29, 11], WED, 12));
  assert.equal(v.discarded.numbers, 3);
});

test('user numbers', () => {
  const t = '헬스장 1년권을 120만 원에 결제, 365일, 61일 이용. 56만 원이라고 합니다. 총 14,300,000원, 3만 5천원, 1억 2천만 원';
  const s = userNumbers(t);
  for (const n of [1200000, 365, 61, 560000, 14300000, 35000, 120000000]) assert.ok(s.has(n), String(n));
  assert.ok(isUserNumber(1200000, t));
  assert.ok(!isUserNumber(879452, t));
  assert.ok(isUserNumber(879452, t, [879452]));
});

test('judge JSON repair', async () => {
  const { repairJSON } = await import('../src/judge.js');
  assert.deepEqual(repairJSON('```json\n{"a":[1,2,],"b":"x"}\n```'), { a: [1, 2], b: 'x' });
  assert.deepEqual(repairJSON('{"a":"line1\nline2","rows":[{"x":1},{"y":2}],"c":[{"z":3},{"w":'), { a: 'line1\nline2', rows: [{ x: 1 }, { y: 2 }], c: [{ z: 3 }] });
  assert.equal(repairJSON('no json'), null);
});

test('a wrong line number is corrected only when the quote is in exactly one line of the file', async () => {
  const { findQuoteUnique, getFile } = await import('../src/corpus.js');
  const lines = getFile(WED).lines;
  // a line whose opening 45 characters occur nowhere else in the file
  const n = lines.findIndex((t, i) => i >= 2 && t.length > 45 && findQuoteUnique(WED, t.slice(0, 45)) === i + 1) + 1;
  assert.ok(n > 0);
  const wrong = n > 10 ? n - 6 : n + 6;
  const v = makeVerifier();
  const moved = v.quote({ relPath: WED, line: wrong, quote: lines[n - 1].slice(0, 45) });
  assert.equal(moved.ok, true);
  assert.equal(moved.line, n);
  assert.equal(moved.relocatedFrom, wrong);
  assert.equal(v.discarded.quotes, 0);
  assert.equal(v.discarded.relocated, 1);
  // the same words on the consumer side and the vendor side: two lines, so no correction
  assert.equal(findQuoteUnique(WED, '예식일로부터 29일전 이후(29~10) 통보'), null);
  assert.equal(v.quote({ relPath: WED, line: 3, quote: '예식일로부터 29일전 이후(29~10) 통보' }).ok, false);
  // text that is not in the file is never placed anywhere
  assert.equal(v.quote({ relPath: WED, line: 12, quote: '위약금은 총비용의 55%로 한다는 문장' }).ok, false);
});

test('a quote that leaves out the list marks (ㅇ, ㆍ) between cells is the same text', () => {
  const v = makeVerifier();
  // line 11: "… > - 이용개시일 이후 > ㆍ 계약내용이 이용 횟수로 정해진 경우 | ㅇ 반환금액 환급 ㆍ반환금액=[…"
  const q = v.quote({ relPath: GYM, line: 11, quote: '이용개시일 이후 계약내용이 이용 횟수로 정해진 경우 반환금액 환급' });
  assert.equal(q.ok, true);
  assert.equal(q.line, 11);
  // different words still fail
  assert.equal(v.quote({ relPath: GYM, line: 11, quote: '이용개시일 이후 계약내용이 이용 금액으로 정해진 경우' }).ok, false);
});
