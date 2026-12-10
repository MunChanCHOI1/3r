import test from 'node:test';
import assert from 'node:assert/strict';
import { dayDiff, addDays, deriveDays, editionFromDates, finalizeNotice, rowsDiffer, buildSideBySide, mainColumns } from '../src/edition.js';

test('date helpers', () => {
  assert.equal(dayDiff('2026-03-01', '2026-05-01'), 61);
  assert.equal(dayDiff('2026-03-05', '2026-04-18'), 44);
  assert.equal(addDays('2026-02-27', 2), '2026-03-01');
  assert.equal(dayDiff('2026-02-30', '2026-03-01'), null);
});

test('deriveDays: dates, and stated counts kept as user input', () => {
  const d = deriveDays({ startDate: '2026-03-01', endDate: '2027-02-28', cancelDate: '2026-05-01' });
  assert.equal(d.contractDays, 365);
  assert.equal(d.elapsedDays, 61);
  assert.equal(d.elapsedDaysAlt, 62);
  const s = deriveDays({ startDate: '2026-03-02', endDate: '2026-09-01', cancelDate: '2026-04-18', stated: { contractDays: 184 } });
  assert.equal(s.contractDays, 184);
  assert.equal(s.sources.contractDays.type, 'user');
  assert.equal(s.elapsedDays, 47);
  assert.equal(s.elapsedDaysAlt, 48);
  const u = deriveDays({ startDate: '2026-03-01', cancelDate: '2026-05-01', stated: { elapsedDays: 61 } });
  assert.equal(u.elapsedDays, 61);
  assert.equal(u.elapsedDaysAlt, null);
  assert.equal(deriveDays({ cancelDate: '2026-03-05', eventDate: '2026-04-18' }).daysUntilEvent, 44);
});

test('edition notice: straddle and needsCheck', () => {
  const st = editionFromDates({ contractDate: '2025-10-25', cancelDate: '2026-03-05', eventDate: '2026-04-18' });
  assert.equal(st.contractBeforeRevision, true);
  assert.equal(st.straddle, true);
  assert.equal(finalizeNotice(st, true).needsCheck, true);
  assert.equal(finalizeNotice(st, true).label, '적용 판 확인 필요');
  assert.equal(finalizeNotice(st, false).needsCheck, false);
  assert.equal(finalizeNotice(st, false).label, null);
  const after = editionFromDates({ contractDate: '2026-01-10', cancelDate: '2026-03-05' });
  assert.equal(after.straddle, false);
  assert.equal(finalizeNotice(after, true).needsCheck, false);
  const old = editionFromDates({ contractDate: '2025-06-01', cancelDate: '2025-11-01', eventDate: '2025-12-01' });
  assert.equal(old.straddle, false);
  const onDay = editionFromDates({ contractDate: '2025-12-18', cancelDate: '2026-01-05' });
  assert.equal(onDay.contractBeforeRevision, false);
  assert.equal(editionFromDates({ contractDate: null, cancelDate: '2026-01-05' }).contractBeforeRevision, null);
});

test('rowsDiffer compares the rule (row text, then type/ratio), never amounts', () => {
  const c = { hasRow: true, rowText: 'A | B | 40% 배상 | note1', outcome: { type: 'ratio', ratio: '40%', mode: 'penalty', amount: 4000000 } };
  const p = { hasRow: true, rowText: 'A | B | 35% 배상 | note1', outcome: { type: 'ratio', ratio: '35%', mode: 'penalty', amount: 3500000 } };
  assert.equal(rowsDiffer(c, p), true);
  assert.equal(rowsDiffer(c, { ...c, rowText: 'A | B | 40% 배상 | other note' }), false);
  assert.equal(rowsDiffer(c, null, { previousFileExists: false }), false);
  assert.equal(rowsDiffer(c, { hasRow: false }), true);
  assert.equal(rowsDiffer({ hasRow: true, rowText: 'A | B | C | n1', outcome: null }, { hasRow: true, rowText: 'A | B | C | n2', outcome: null }), false);
  assert.equal(mainColumns('a | b | c | d'), 'a | b | c');
});

test('sideBySide marks my row and the next boundary', () => {
  const cur = { relPath: 'gosi-2025-14/b2-028-예식업.txt', noticeNo: '제2025-14호', effectiveDate: '2025-12-18', brackets: [
    { line: 11, text: 'r11', fromDay: 59, toDay: 30, ratio: '20%' },
    { line: 12, text: 'r12', fromDay: 29, toDay: 10, ratio: '40%' },
    { line: 13, text: 'r13', fromDay: 9, toDay: 1, ratio: '50%' },
    { line: 14, text: 'r14', fromDay: 0, toDay: 0, ratio: '70%' } ] };
  const prev = { relPath: 'gosi-2024-32/b2-028-예식업.txt', noticeNo: '제2024-32호', effectiveDate: '2024-12-27', brackets: [
    { line: 9, text: 'p9', fromDay: 59, toDay: 30, ratio: '20%' },
    { line: 10, text: 'p10', fromDay: 29, toDay: 0, ratio: '35%' } ] };
  const s = buildSideBySide({ current: cur, previous: prev, daysUntilEvent: 20, cancelDate: '2026-02-08', eventDate: '2026-02-28' });
  assert.deepEqual(s.current.rows.filter((r) => r.isMine).map((r) => r.line), [12]);
  assert.deepEqual(s.current.rows.filter((r) => r.isNextBoundary).map((r) => r.line), [13]);
  assert.deepEqual(s.previous.rows.filter((r) => r.isMine).map((r) => r.line), [10]);
  assert.equal(s.nextBoundary.daysFromNow, 11);
  assert.equal(s.nextBoundary.date, '2026-02-19');
  assert.match(s.nextBoundary.text, /11일 뒤.*50%/);
});
