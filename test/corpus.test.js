// Quote matching against real corpus lines: one line at a time, every ellipsis fragment verified in order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getLine, locateQuote, findQuote, normalizeText } from '../src/corpus.js';
import { checkCitations, pickAnswer, isBlankOrNoChangeNote } from '../src/agentcheck.js';

const GYM = 'gosi-2025-14/b2-042-체육시설업-레저용역업-할인회원권업.txt';
const GYM_LINE = 10;
const WED = 'gosi-2025-14/b2-028-예식업.txt';
const WED_PREV = 'gosi-2024-32/b2-028-예식업.txt';

const gym = getLine(GYM, GYM_LINE);
const wed4 = getLine(WED, 4);
const wed5 = getLine(WED, 5);

test('fixture lines exist', () => {
  assert.ok(gym && gym.includes('이미 경과한 기간'));
  assert.ok(wed4 && wed4.includes('10% 배상'));
  assert.ok(wed5 && wed5.includes('20% 배상'));
});

test('genuine prefix and genuine full line pass', () => {
  assert.equal(locateQuote(GYM, gym.slice(0, 120), GYM_LINE, 1), GYM_LINE);
  assert.equal(locateQuote(GYM, gym, GYM_LINE, 1), GYM_LINE);
  assert.equal(locateQuote(GYM, gym, GYM_LINE + 1, 1), GYM_LINE); // within tolerance
  assert.equal(findQuote(GYM, gym), GYM_LINE);
  assert.equal(locateQuote(WED, wed4, 4, 0), 4);
  assert.equal(findQuote(WED, wed4), 4);
});

test('genuine fragments joined by an ellipsis pass, in order', () => {
  const q = '소비자의 책임있는 사유로 인한 계약해제 … 이미 경과한 기간(일수)/계약상 이용 기간(일수)';
  assert.equal(locateQuote(GYM, q, GYM_LINE, 0), GYM_LINE);
  assert.equal(locateQuote(WED, '예식예정일로부터 60일전까지 … 10% 배상', 4, 0), 4);
});

test('fabricated tail after an ellipsis fails, even a short one', () => {
  const head = '소비자의 책임있는 사유로 인한 계약해제';
  assert.equal(locateQuote(GYM, `${head} … 99%`, GYM_LINE, 1), null);
  assert.equal(findQuote(GYM, `${head} … 99%`), null);
  assert.equal(locateQuote(GYM, `${head} ... 전액 환급 불가`, GYM_LINE, 1), null);
  assert.equal(locateQuote(WED, '예식예정일로부터 60일전까지 … 35% 배상', 4, 1), null);
});

test('reversed fragments fail', () => {
  const a = '소비자의 책임있는 사유로 인한 계약해제';
  const b = '이미 경과한 기간(일수)/계약상 이용 기간(일수)';
  assert.equal(locateQuote(GYM, `${a} … ${b}`, GYM_LINE, 0), GYM_LINE);
  assert.equal(locateQuote(GYM, `${b} … ${a}`, GYM_LINE, 1), null);
  assert.equal(findQuote(GYM, `${b} … ${a}`), null);
});

test('two adjacent rows glued together fail', () => {
  assert.equal(locateQuote(WED, wed4 + wed5, 4, 1), null);
  assert.equal(locateQuote(WED, `${wed4} ${wed5}`, 5, 1), null);
  assert.equal(findQuote(WED, wed4 + wed5), null);
  // tail of one row + head of the next
  const glued = wed4.slice(-40) + wed5.slice(0, 40);
  assert.equal(locateQuote(WED, glued, 4, 1), null);
  assert.equal(findQuote(WED, glued), null);
  // fragments taken from two different rows
  assert.equal(locateQuote(WED, '60일전까지 … 20% 배상', 4, 1), null);
});

test('short genuine quote passes with a line anchor, not without', () => {
  let line = null;
  for (let n = 1; n <= 60 && !line; n++) if ((getLine(GYM, n) || '').includes('전액 환급')) line = n;
  assert.ok(line, 'a line with "전액 환급" exists in the gym table');
  assert.equal(locateQuote(GYM, '전액 환급', line, 0), line);
  assert.equal(findQuote(GYM, '전액 환급'), null); // 4 characters: too short for an unanchored search
  assert.equal(locateQuote(GYM, '환', line, 0), null);
  assert.equal(locateQuote(GYM, '…', line, 0), null);
  assert.equal(locateQuote(GYM, '', line, 0), null);
});

// ---- agentcheck citation filtering (no agent run) ----

test('citation naming a file is not rescued from another file or edition', () => {
  // text that exists only in the gym table, attributed to the wedding table
  const quote = gym.slice(gym.indexOf('5) 소비자의'), gym.indexOf('5) 소비자의') + 60);
  assert.ok(normalizeText(quote).length >= 10);
  const wrong = checkCitations([{ file: WED, quote, note: 'n', hintLine: null }], { sources: [GYM] });
  assert.deepEqual([wrong.cards.length, wrong.failedCount], [0, 1]);
  const right = checkCitations([{ file: GYM, quote, note: 'n', hintLine: 3 }], {}); // wrong line hint, same file
  assert.equal(right.failedCount, 0);
  assert.equal(right.cards[0].relPath, GYM);
  assert.ok(getLine(GYM, right.cards[0].line).includes(quote));
  // no file named: searched across the corpus, card carries the file where it was found
  const anon = checkCitations([{ file: null, quote, note: '', hintLine: null }], {});
  assert.equal(anon.cards.length, 1);
  assert.ok(getLine(anon.cards[0].relPath, anon.cards[0].line).includes(quote));
  // unknown file name: fails, no corpus-wide fallback
  const unknown = checkCitations([{ file: 'gosi-2025-14/없는-파일.txt', quote, note: '', hintLine: null }], {});
  assert.deepEqual([unknown.cards.length, unknown.failedCount], [0, 1]);
});

test('citation naming one edition is not rescued from the other edition', () => {
  const prevLines = [];
  for (let n = 3; n <= 40; n++) {
    const l = getLine(WED_PREV, n);
    if (l) prevLines.push(l);
  }
  const onlyPrev = prevLines.find((l) => findQuote(WED, l) == null);
  if (!onlyPrev) return; // editions identical line by line: nothing to test
  const r = checkCitations([{ file: WED, quote: onlyPrev, note: '', hintLine: null }], {});
  assert.deepEqual([r.cards.length, r.failedCount], [0, 1]);
  const ok = checkCitations([{ file: WED_PREV, quote: onlyPrev, note: '', hintLine: null }], {});
  assert.equal(ok.cards[0]?.relPath, WED_PREV);
});

test('preliminary citations are used only when the final answer is empty or a no-change note', () => {
  const pre = { answer: `요약입니다.\n[함께 확인할 조항] 파일: ${WED} | 원문: ${wed4.slice(0, 60)} | 확인할 점: 확인` };
  assert.equal(pickAnswer({ answer: '' }, pre).usedPreliminary, true);
  assert.equal(pickAnswer({ answer: '검증 결과 수정할 사항이 없습니다.' }, pre).usedPreliminary, true);
  const corrected = pickAnswer({ answer: '검증 결과, 앞서 제시한 예식업 조항은 이 사건에 적용되지 않아 제외합니다. 해당 사건은 체육시설업 기준을 확인해야 합니다.' }, pre);
  assert.equal(corrected.usedPreliminary, false);
  assert.equal(corrected.parsed.citations.length, 0);
  assert.ok(corrected.parsed.summary.includes('제외'));
  assert.equal(isBlankOrNoChangeNote('수정할 사항 없음. 다만 앞선 인용은 잘못되어 삭제합니다.'), false);
  assert.equal(pickAnswer(pre, pre).usedPreliminary, false); // timeout path: resp is the preliminary itself
});
