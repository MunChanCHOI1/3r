import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRatio, ratioInText, settleProrata, settleRatio, settleFull, settleZero, settleDepreciation, pickBracket, nextBracket } from '../src/settle.js';

const U = { type: 'user' };
const L = (line) => ({ type: 'line', relPath: 'gosi-2025-14/x.txt', line });

test('parseRatio forms', () => {
  assert.deepEqual([parseRatio('1/10').num, parseRatio('1/10').den], [1n, 10n]);
  assert.deepEqual([parseRatio('40%').num, parseRatio('40%').den], [40n, 100n]);
  assert.deepEqual([parseRatio('100분의 90').num, parseRatio('100분의 90').den], [90n, 100n]);
  assert.equal(parseRatio('abc'), null);
});

test('ratioInText is literal', () => {
  assert.ok(ratioInText('1/10', '위약금은 이용료의 1/10에 해당하는 금액'));
  assert.ok(ratioInText('40%', '총비용의 40% 배상'));
  assert.ok(!ratioInText('35%', '총비용의 40% 배상'));
  assert.ok(!ratioInText('4%', '총비용의 40% 배상'));
  assert.ok(!ratioInText('0%', '총비용의 40% 배상'));
  assert.ok(ratioInText('90%', '구매액의 100분의 90 반환'));
});

test('gym demo: 1,200,000 / 61 of 365 / 1/10 -> 879,452, difference 319,452', () => {
  const s = settleProrata({ base: 1200000, used: 61, total: 365, penaltyRatio: '1/10', vendorOffer: 560000, sources: { base: U, used: U, total: U, penaltyRatio: L(10) } });
  assert.equal(s.withheld, false);
  assert.equal(s.amount, 879452);
  assert.equal(s.rounding.round, 879452);
  assert.equal(s.difference, 319452);
  assert.equal(s.amountAlt, null);
  assert.ok(s.inputs.every((i) => i.source));
});

test('day-count variants: 540,000 / 184 days, 47 or 48 elapsed', () => {
  const s = settleProrata({ base: 540000, used: 47, usedAlt: 48, total: 184, penaltyRatio: '1/10', vendorOffer: 226000, sources: { base: U, used: { type: 'derived', from: 'dates' }, total: U, penaltyRatio: L(10) } });
  assert.equal(s.amount, 348065);
  assert.equal(s.amountAlt, 345130);
  assert.equal(s.difference, 122065);
  assert.equal(s.differenceAlt, 119130);
  assert.ok(s.altNote);
});

test('count contract: 1,200,000 / 7 of 20 -> 660,000', () => {
  const s = settleProrata({ base: 1200000, used: 7, total: 20, unit: '회', penaltyRatio: '1/10', sources: { base: U, used: U, total: U, penaltyRatio: L(11) } });
  assert.equal(s.amount, 660000);
});

test('number without a source withholds the amount', () => {
  const s = settleProrata({ base: 1200000, used: 61, total: 365, penaltyRatio: '1/10', sources: { base: U, used: U, total: U, penaltyRatio: null } });
  assert.equal(s.withheld, true);
  assert.equal(s.amount, null);
  const t = settleRatio({ base: 10000000, ratio: '40%', mode: 'penalty', sources: { base: U } });
  assert.equal(t.withheld, true);
});

test('ratio frames', () => {
  const pen = settleRatio({ base: 14300000, baseName: '총비용', ratio: '20%', mode: 'penalty', vendorOffer: 2860000, sources: { base: U, ratio: L(11) } });
  assert.equal(pen.amount, 2860000);
  assert.equal(pen.amountLabel, '기준 위약금');
  assert.equal(pen.difference, 0);
  const ded = settleRatio({ base: 350000, ratio: '40%', mode: 'deduct', vendorOffer: 210000, sources: { base: U, ratio: L(15) } });
  assert.equal(ded.amount, 210000);
  const ref = settleRatio({ base: 40000, ratio: '25%', mode: 'refund', sources: { base: U, ratio: L(22) } });
  assert.equal(ref.amount, 10000);
  const third = settleRatio({ frame: '교습 경과 구간', base: 280000, ratio: '2/3', mode: 'refund', sources: { base: U, ratio: L(8) } });
  assert.equal(third.amount, 186666);
  assert.equal(third.amountAlt, 186667);
});

test('full, zero, depreciation', () => {
  assert.equal(settleFull({ base: 1500000, deductions: [{ name: '계약추진비', value: 120000, source: U }], sources: { base: U } }).amount, 1380000);
  assert.equal(settleZero({ source: L(18) }).amount, 0);
  assert.equal(settleDepreciation({ price: 1200000, usedMonths: 24, lifeYears: 8, sources: { price: U, usedMonths: U, lifeYears: L(5) } }).amount, 900000);
});

test('bracket picking by days until the event', () => {
  const cur = [
    { line: 9, fromDay: null, toDay: 150 },
    { line: 10, fromDay: 149, toDay: 60 },
    { line: 11, fromDay: 59, toDay: 30 },
    { line: 12, fromDay: 29, toDay: 10 },
    { line: 13, fromDay: 9, toDay: 1 },
    { line: 14, fromDay: 0, toDay: 0 },
  ];
  assert.equal(pickBracket(cur, 20).line, 12);
  assert.equal(pickBracket(cur, 44).line, 11);
  assert.equal(pickBracket(cur, 194).line, 9);
  assert.equal(pickBracket(cur, 0).line, 14);
  const n = nextBracket(cur, 20);
  assert.equal(n.bracket.line, 13);
  assert.equal(n.daysFromNow, 11);
  const prev = [{ line: 9, fromDay: 59, toDay: 30 }, { line: 10, fromDay: 29, toDay: 0 }];
  assert.equal(pickBracket(prev, 20).line, 10);
  assert.equal(nextBracket(prev, 20), null);
});
