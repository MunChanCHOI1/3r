// Edition decision in code: file headers + user dates. The model never decides the edition.
import { pickBracket, nextBracket } from './settle.js';

export const REVISION_DATE = '2025-12-18';
export const NEEDS_CHECK_LABEL = '적용 판 확인 필요';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDate(s) {
  if (typeof s !== 'string') return null;
  const m = s.trim().match(DATE_RE);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(t);
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return t;
}
export const isDate = (s) => parseDate(s) != null;

/** Whole days from a to b (b − a). null if either is not a date. */
export function dayDiff(a, b) {
  const ta = parseDate(a);
  const tb = parseDate(b);
  if (ta == null || tb == null) return null;
  return Math.round((tb - ta) / 86400000);
}

export function addDays(date, n) {
  const t = parseDate(date);
  if (t == null) return null;
  return new Date(t + n * 86400000).toISOString().slice(0, 10);
}

/**
 * Day counts derived from dates. A count stated in the text (stated.*) is kept as user input.
 * contractDays: start..end inclusive. elapsedDays: start..cancel with the notice day excluded
 * (elapsedDaysAlt = notice day included; the source does not fix the rule). daysUntilEvent: event − cancel.
 */
export function deriveDays({ startDate, endDate, cancelDate, eventDate, stated = {} }) {
  const out = { contractDays: null, elapsedDays: null, elapsedDaysAlt: null, daysUntilEvent: null, sources: {} };
  const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

  const cd = dayDiff(startDate, endDate);
  if (int(stated.contractDays) != null && stated.contractDays > 0) {
    out.contractDays = stated.contractDays;
    out.sources.contractDays = { type: 'user' };
  } else if (cd != null && cd >= 0) {
    out.contractDays = cd + 1;
    out.sources.contractDays = { type: 'derived', from: `이용 기간 ${startDate}~${endDate} (첫날·끝날 포함)` };
  }

  const ed = dayDiff(startDate, cancelDate);
  if (int(stated.elapsedDays) != null) {
    out.elapsedDays = stated.elapsedDays;
    out.sources.elapsedDays = { type: 'user' };
  } else if (ed != null && ed >= 0) {
    out.elapsedDays = ed;
    out.elapsedDaysAlt = ed + 1;
    out.sources.elapsedDays = { type: 'derived', from: `개시일 ${startDate}~해지 통보일 ${cancelDate} (통보일 제외)` };
  }

  const de = dayDiff(cancelDate, eventDate);
  if (de != null && de >= 0) {
    out.daysUntilEvent = de;
    out.sources.daysUntilEvent = { type: 'derived', from: `통보일 ${cancelDate}~예정일 ${eventDate}` };
  } else if (int(stated.daysUntilEvent) != null) {
    out.daysUntilEvent = stated.daysUntilEvent;
    out.sources.daysUntilEvent = { type: 'user' };
  }
  return out;
}

/**
 * Dates only. straddle = contract before the revision and cancel/event on or after it.
 * When the contract is before the revision and no cancel/event date is given, nothing is assumed:
 * straddle stays false, datesUnknown is true and the notice asks for the dates (today is never substituted).
 */
export function editionFromDates({ contractDate, cancelDate, eventDate }) {
  const c = parseDate(contractDate);
  const rev = parseDate(REVISION_DATE);
  if (c == null) return { revisionDate: REVISION_DATE, contractBeforeRevision: null, straddle: false };
  const before = c < rev;
  let straddle = false;
  if (before) {
    const later = [cancelDate, eventDate].map(parseDate).filter((t) => t != null);
    if (!later.length) return { revisionDate: REVISION_DATE, contractBeforeRevision: true, straddle: false, datesUnknown: true };
    straddle = later.some((t) => t >= rev);
  }
  return { revisionDate: REVISION_DATE, contractBeforeRevision: before, straddle, datesUnknown: false };
}

/** rowsDiffer: true | false | null (unknown). needsCheck only when straddle AND rows differ. */
export function finalizeNotice(base, rowsDiffer) {
  const needsCheck = !!base.straddle && rowsDiffer === true;
  return {
    revisionDate: REVISION_DATE,
    contractBeforeRevision: base.contractBeforeRevision,
    straddle: !!base.straddle,
    rowsDiffer: rowsDiffer ?? null,
    needsCheck,
    label: needsCheck ? NEEDS_CHECK_LABEL : null,
    // contract before the revision but no cancel/event date in the text: the dates decide the edition
    datesUnknown: !!base.datesUnknown,
    confirmDates: base.datesUnknown ? '계약일이 개정(' + REVISION_DATE + ') 전입니다. 해지·취소 통보일 또는 예정일을 확인해 주세요. 그 날짜에 따라 적용 판이 달라질 수 있습니다.' : null,
  };
}

/** Columns of a table row without the trailing note column (the note is repeated on every row of a table). */
export function mainColumns(text) {
  const cols = String(text ?? '').split(' | ');
  if (cols.length >= 4) return cols.slice(0, -1).join(' | ');
  return cols.join(' | ');
}

const squash = (s) => String(s ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}/%]/gu, '');

/**
 * Do the applicable rows of the two editions differ?
 * side = null (no counterpart file: that table did not change) |
 *        { hasRow, rowText, outcome: { type, ratio, mode, amount } | null }
 * Outcome (numbers) is compared first; text of the main columns is the fallback.
 */
export function rowsDiffer(current, previous, { previousFileExists = true } = {}) {
  if (!previousFileExists) return false;
  if (!current && !previous) return null;
  const hasC = !!current?.hasRow;
  const hasP = !!previous?.hasRow;
  if (!hasC && !hasP) return null;
  if (hasC !== hasP) return true;
  // the applicable rule is compared (row text, then calculation type / ratio), never a computed amount
  if (squash(mainColumns(current.rowText)) === squash(mainColumns(previous.rowText))) return false;
  const a = current.outcome;
  const b = previous.outcome;
  if (a && b) {
    if (a.type !== b.type) return true;
    if ((a.ratio ?? null) !== (b.ratio ?? null) || (a.mode ?? null) !== (b.mode ?? null)) return true;
    // same ratio rule in both editions: the wording changed, the rule did not.
    // Without a ratio (전액 환급, 환급 없음, 공제 항목) nothing shows the rules are equal: differing text decides.
    return a.ratio == null || (a.extras ?? 0) !== (b.extras ?? 0);
  }
  if (!!a !== !!b) return true;
  return squash(mainColumns(current.rowText)) !== squash(mainColumns(previous.rowText));
}

/**
 * 구간표 나란히 보기. Rows are the source lines verbatim with line numbers.
 * side = { relPath, noticeNo, effectiveDate, brackets: [{ line, text, fromDay, toDay, ratio }] } | null
 * Only "my row" and "the next boundary" are marked; no slider.
 */
export function buildSideBySide({ current, previous, daysUntilEvent, cancelDate, eventDate, ratioLabel = (b) => b.ratio }) {
  const side = (s) => {
    if (!s || !Array.isArray(s.brackets) || !s.brackets.length) return null;
    const mine = pickBracket(s.brackets, daysUntilEvent);
    const next = nextBracket(s.brackets, daysUntilEvent);
    const rows = [...s.brackets]
      .sort((a, b) => a.line - b.line)
      .map((b) => ({ line: b.line, text: b.text, short: mainColumns(b.text), isMine: !!mine && b.line === mine.line, isNextBoundary: !!next && b.line === next.bracket.line }));
    return { relPath: s.relPath, noticeNo: s.noticeNo, effectiveDate: s.effectiveDate, rows, _next: next };
  };
  const cur = side(current);
  if (!cur) return null;
  const prev = side(previous);
  let nextBoundary = null;
  if (cur._next) {
    const n = cur._next;
    const date = isDate(eventDate) ? addDays(eventDate, -n.startsAtDay) : isDate(cancelDate) ? addDays(cancelDate, n.daysFromNow) : null;
    const label = ratioLabel(n.bracket);
    nextBoundary = {
      date,
      daysFromNow: n.daysFromNow,
      line: n.bracket.line,
      text: `${n.daysFromNow}일 뒤${date ? `(${date})` : ''}부터 ${label ?? '다음 구간'}`,
    };
  }
  delete cur._next;
  if (prev) delete prev._next;
  return { current: cur, previous: prev, nextBoundary };
}
