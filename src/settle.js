// Settlement in code. Integer KRW, exact rational arithmetic (BigInt). The model never computes amounts.
// Every number that enters a formula carries a source; a number without a source withholds the amount.

export const FRAMES = ['이용 비례 공제', '남은 날 구간표', '교습 경과 구간', '청약철회 전액 환급', '내용연수 감가'];

export const won = (n) => (n == null ? '' : Number(n).toLocaleString('ko-KR'));

/** "1/10", "40%", "40", "100분의 90", "2/3", 0.4 -> { num, den, display, kind } | null */
export function parseRatio(input) {
  if (input == null) return null;
  if (typeof input === 'object' && input.num != null && input.den != null) return input;
  let s = String(input).normalize('NFKC').replace(/\s+/g, '');
  if (!s) return null;
  let m = s.match(/^(\d+)분의(\d+)$/);
  if (m) return mk(m[2], m[1], `${m[1]}분의 ${m[2]}`, 'fraction');
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return mk(m[1], m[2], `${m[1]}/${m[2]}`, 'fraction');
  m = s.match(/^(\d+(?:\.\d+)?)%?$/);
  if (m) {
    const [i, f = ''] = m[1].split('.');
    const den = 100n * 10n ** BigInt(f.length);
    return mk(BigInt(i + f), den, `${m[1]}%`, 'percent');
  }
  return null;
  function mk(n, d, display, kind) {
    const num = BigInt(n);
    const den = BigInt(d);
    if (den === 0n) return null;
    return { num, den, display, kind };
  }
}

/** Does the ratio literally appear in the line text (or in its numeric tokens)? */
export function ratioInText(ratio, text, tokens = []) {
  const r = parseRatio(ratio);
  if (!r || text == null) return false;
  const s = String(text).normalize('NFKC').replace(/\s+/g, '');
  const n = r.num.toString();
  const d = r.den.toString();
  // every number is matched whole: no digit, dot or slash may touch either end
  const L = '(?:^|[^0-9./])';
  const R = '(?![0-9]|[./][0-9])';
  const esc = (x) => String(x).replace('.', '\\.');
  const hit = (body) => new RegExp(L + body + R).test(s);
  if (r.kind === 'fraction') {
    if (hit(`${n}/${d}`) || hit(`${d}분의${n}`)) return true;
    if (d === '100' && new RegExp(L + n + '%').test(s)) return true;
    if (d === '10' && hit(`${n}할`)) return true;
    return tokens.includes(`${n}/${d}`);
  }
  // percent: "40%" literally, or "100분의 40" / "40/100"
  const p = r.display.replace('%', '');
  if (new RegExp(L + esc(p) + '%').test(s)) return true;
  if (hit(`100분의${esc(p)}`) || hit(`${esc(p)}/100`)) return true;
  return false;
}

/** Ratio-like tokens literally written in a text ("40%", "1/10", "100분의 90"). */
export function ratiosInText(text) {
  const s = String(text ?? '').normalize('NFKC').replace(/\s+/g, '');
  return s.match(/\d+(?:\.\d+)?%|\d+분의\d+|(?<![0-9./])\d+\/\d+(?![0-9./])/g) || [];
}

/** The condition cell of a table row (third column), split into its side prefix and its last segment. */
export function conditionOf(lineText) {
  const cols = String(lineText ?? '').split(' | ');
  if (cols.length < 4) return null;
  const segs = cols[2].split(' > ');
  return { prefix: [cols[0], cols[1], ...segs.slice(0, -1)].join(' > ').normalize('NFKC').replace(/\s+/g, ''), cond: segs[segs.length - 1] };
}

/**
 * Day bounds read from the condition text of a row (days before the event; 0 = the day itself).
 * -> { far, near, kind } | null. far: null = open ("150일전까지"). kind: 'range' (both bounds written),
 * 'until' ("N일 전까지": near = N, far comes from the sibling rows), 'from' ("N일전 이후": far = N),
 * 'exact' ("N일전"), 'day' (당일). 0 is produced only from the word 당일 (or "이후", which runs to the day).
 * Patterns are the ones that occur in the indexed tables; anything else is unreadable (null).
 */
export function parseDayCondition(cond) {
  const s = String(cond ?? '').normalize('NFKC').replace(/\s+/g, '').replace(/[∼〜~–]/g, '~');
  if (!s) return null;
  let m = s.match(/\((\d+)~(\d+|당일)\)/);
  if (m) return { far: Number(m[1]), near: m[2] === '당일' ? 0 : Number(m[2]), kind: 'range' };
  m = s.match(/\(~(\d+)\)/);
  if (m) return { far: null, near: Number(m[1]), kind: 'range' };
  m = s.match(/(\d+)일?~(\d+)일전?/);
  if (m && /전/.test(s)) return { far: Math.max(Number(m[1]), Number(m[2])), near: Math.min(Number(m[1]), Number(m[2])), kind: 'range' };
  m = s.match(/(\d+)일전부터(\d+)일전까지/);
  if (m) return { far: Number(m[1]), near: Number(m[2]), kind: 'range' };
  const nums = [...s.matchAll(/(\d+)일전/g)].map((x) => Number(x[1]));
  const hasDay = /당일/.test(s);
  // "1일 전까지 또는 당일": everything nearer than the next sibling, down to the day itself (당일 is written)
  if (nums.length === 1 && hasDay && /\d+일전까지(또는)?[^\d]*당일/.test(s)) return { far: null, near: 0, kind: 'until' };
  if (nums.length > 1 || (nums.length === 1 && hasDay)) return null; // two conditions in one cell: not read
  if (nums.length === 1) {
    const n = nums[0];
    const tail = s.slice(s.indexOf(`${n}일전`) + `${n}일전`.length);
    if (/^(까지|이전)/.test(tail)) return { far: null, near: n, kind: 'until' };
    if (/^(이후|부터)/.test(tail)) return { far: n, near: 0, kind: 'from' }; // "1일 전부터 출발시각 이전까지"
    return { far: n, near: n, kind: 'exact' };
  }
  if (hasDay && !/\d/.test(s)) return { far: 0, near: 0, kind: 'day' };
  return null;
}

/**
 * Brackets of one side of a table, with bounds derived in code from each line's condition text.
 * lines: [{ line, text }] -> { ok, brackets: [{ line, text, fromDay, toDay }], unreadable: [line] }
 * "N일 전까지" rows get their far bound from the next farther sibling (its near bound − 1), else open.
 * "N일전 이후" rows stop above the next nearer sibling.
 */
export function deriveBrackets(lines) {
  const parsed = [];
  const unreadable = [];
  for (const l of lines || []) {
    const c = conditionOf(l.text);
    const p = c ? parseDayCondition(c.cond) : null;
    if (!p) unreadable.push(l.line);
    else parsed.push({ line: l.line, text: l.text, ...p });
  }
  const out = parsed.map((b) => {
    let far = b.far;
    let near = b.near;
    if (b.kind === 'until') {
      const farther = parsed.filter((o) => o !== b && o.near > b.near).map((o) => o.near);
      far = farther.length ? Math.min(...farther) - 1 : null;
    } else if (b.kind === 'from') {
      const nearer = parsed.filter((o) => o !== b && (o.far ?? Infinity) < b.far).map((o) => o.far);
      near = nearer.length ? Math.max(...nearer) + 1 : 0;
    }
    return { line: b.line, text: b.text, fromDay: far, toDay: near, kind: b.kind };
  });
  return { ok: unreadable.length === 0 && out.length > 0, brackets: out, unreadable };
}

/** All brackets containing `days` (more than one = the table is read ambiguously: withhold). */
export function bracketsContaining(brackets, days) {
  return (brackets || []).filter((b) => pickBracket([b], days));
}

function floorDiv(n, d) {
  // d > 0
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
}
function roundDiv(n, d) {
  return floorDiv(2n * n + d, 2n * d);
}
function bothRoundings(n, d) {
  return { floor: Number(floorDiv(n, d)), round: Number(roundDiv(n, d)) };
}

const isInt = (v) => Number.isInteger(v);
const hasSource = (s) => !!s && (s.type === 'user' || s.type === 'derived' || (s.type === 'line' && s.relPath && isInt(s.line)) || (s.type === 'evidence' && (s.relPath || s.docName) && isInt(s.line)));

function withheld(frame, reason, inputs = [], vendorOffer = null) {
  return { frame, formulaText: null, inputs, amount: null, amountAlt: null, altNote: null, amountLabel: null, vendorOffer, difference: null, withheld: true, withheldReason: reason };
}

export function withhold(frame, reason, vendorOffer = null) {
  return withheld(frame, reason, [], vendorOffer);
}

function checkInputs(frame, inputs, vendorOffer) {
  for (const i of inputs) {
    if (i.value == null || (typeof i.value === 'number' && !Number.isFinite(i.value))) return withheld(frame, `필요한 값이 없음: ${i.name}`, inputs, vendorOffer);
    if (!hasSource(i.source)) return withheld(frame, `출처가 확인되지 않은 숫자: ${i.name}`, inputs, vendorOffer);
  }
  return null;
}

function finish({ frame, formulaText, inputs, num, den, alt, vendorOffer, amountLabel = '기준 환급액', differenceSign = 1, notes = [] }) {
  const r = bothRoundings(num, den);
  let amount = r.floor;
  let amountAlt = null;
  const altNotes = [...notes];
  if (amount < 0) {
    amount = 0;
    altNotes.push('산식 결과가 0보다 작아 0원으로 표시');
  }
  if (alt) {
    const ra = bothRoundings(alt.num, alt.den);
    amountAlt = Math.max(0, ra.floor);
    altNotes.push(alt.note);
    if (r.floor !== r.round || ra.floor !== ra.round) altNotes.push(`원 미만 처리 규정이 원문에 없음: 버림 ${won(r.floor)}원 / 반올림 ${won(r.round)}원 (다른 값은 버림 ${won(ra.floor)}원 / 반올림 ${won(ra.round)}원)`);
  } else if (r.floor !== r.round && r.floor >= 0) {
    amountAlt = r.round;
    altNotes.push(`원 미만 처리 규정이 원문에 없어 버림(${won(r.floor)}원)과 반올림(${won(r.round)}원)을 함께 표시`);
  }
  const vo = isInt(vendorOffer) ? vendorOffer : null;
  return {
    frame,
    formulaText,
    inputs,
    amount,
    amountAlt,
    altNote: altNotes.length ? altNotes.join(' / ') : null,
    amountLabel, // '기준 환급액' | '기준 위약금'
    rounding: r,
    vendorOffer: vo,
    difference: vo == null ? null : differenceSign * (amount - vo) || 0,
    differenceAlt: vo == null || amountAlt == null ? null : differenceSign * (amountAlt - vo) || 0,
    withheld: false,
    withheldReason: null,
  };
}

/**
 * Frame 1: refund = base − base × used/total ∓ base × penaltyRatio.
 * used/total may be days or counts. usedAlt: other admissible count (e.g. notice day included).
 * penaltySign: -1 consumer fault (deduct), +1 business fault (add), 0 no penalty term.
 */
export function settleProrata({ base, used, total, usedAlt = null, altNote = null, unit = '일', penaltyRatio = null, penaltySign = -1, vendorOffer = null, sources = {} }) {
  const frame = '이용 비례 공제';
  const ratio = penaltySign === 0 ? null : parseRatio(penaltyRatio);
  const inputs = [
    { name: '이용료(계약 시 낸 총 금액)', value: base, source: sources.base },
    { name: `경과 ${unit === '회' ? '횟수' : '일수'}`, value: used, source: sources.used },
    { name: `계약 ${unit === '회' ? '횟수' : '일수'}`, value: total, source: sources.total },
  ];
  if (penaltySign !== 0) inputs.push({ name: '위약금 비율', value: ratio ? ratio.display : null, source: sources.penaltyRatio });
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  if (![base, used, total].every(isInt) || total <= 0 || used < 0 || base < 0) return withheld(frame, '금액·일수 값이 정수가 아니거나 범위를 벗어남', inputs, vendorOffer);
  if (used > total) return withheld(frame, '경과 일수가 계약 일수보다 큼', inputs, vendorOffer);
  const B = BigInt(base);
  const T = BigInt(total);
  const rn = ratio ? ratio.num : 0n;
  const rd = ratio ? ratio.den : 1n;
  const sg = BigInt(penaltySign);
  const calc = (u) => ({ num: B * (T * rd - BigInt(u) * rd + sg * rn * T), den: T * rd });
  const main = calc(used);
  let penaltyText = '';
  if (ratio) {
    const pen = bothRoundings(B * rn, rd);
    penaltyText = ` ${penaltySign < 0 ? '−' : '+'} ${won(pen.floor)}`;
    inputs.push({ name: '위약금', value: pen.floor, source: { type: 'derived', from: `이용료 × ${ratio.display}` } });
  }
  const formulaText = `${won(base)} − ${won(base)} × ${used}/${total}${penaltyText}`;
  let alt = null;
  if (isInt(usedAlt) && usedAlt !== used && usedAlt >= 0 && usedAlt <= total) {
    alt = { ...calc(usedAlt), note: altNote || `경과 ${unit === '회' ? '횟수' : '일수'}를 ${usedAlt}${unit}로 세면 다른 값` };
  }
  return finish({ frame, formulaText, inputs, num: main.num, den: main.den, alt, vendorOffer });
}

/**
 * Frames 2/3 (and any "ratio of a base" row):
 * mode 'refund'  : amount = base × ratio            (환급액)
 * mode 'deduct'  : amount = base × (1 − ratio)      (공제 후 환급액)
 * mode 'penalty' : amount = base × ratio            (위약금·배상 기준액; label '기준 위약금')
 */
export function settleRatio({ frame = '남은 날 구간표', base, baseName = '기준 금액', ratio, mode = 'refund', plus = null, vendorOffer = null, vendorOfferIsPenalty = null, sources = {} }) {
  const r = parseRatio(ratio);
  const inputs = [
    { name: baseName, value: base, source: sources.base },
    { name: mode === 'deduct' ? '공제 비율' : mode === 'penalty' ? '위약금 비율' : mode === 'compensation' ? '배상 비율' : '환급 비율', value: r ? r.display : null, source: sources.ratio },
  ];
  // mode 'compensation' (vendor at fault): amount = plus.value + base × ratio, label '기준 받을 금액'
  if (mode === 'compensation') {
    if (!plus || !isInt(plus.value)) return withheld(frame, '계약금이 정수가 아님', inputs, vendorOffer);
    inputs.unshift({ name: plus.name, value: plus.value, source: plus.source });
  }
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  if (!isInt(base) || base < 0) return withheld(frame, '기준 금액이 정수가 아님', inputs, vendorOffer);
  const B = BigInt(base);
  const isComp = mode === 'compensation';
  const num = mode === 'deduct' ? B * (r.den - r.num) : isComp ? BigInt(plus.value) * r.den + B * r.num : B * r.num;
  const formulaText = mode === 'deduct' ? `${won(base)} − ${won(base)} × ${r.display}` : isComp ? `${won(plus.value)} + ${won(base)} × ${r.display}` : `${won(base)} × ${r.display}`;
  const isPenalty = mode === 'penalty';
  return finish({
    frame,
    formulaText,
    inputs,
    num,
    den: r.den,
    vendorOffer,
    amountLabel: isPenalty ? '기준 위약금' : isComp ? '기준 받을 금액' : '기준 환급액',
    // refund: 기준 환급액 − 업체 제시액. penalty: 업체 청구액 − 기준 위약금.
    differenceSign: isPenalty ? -1 : 1,
  });
}

/** Frame 4 and "전액 환급" rows: amount = base − Σ deductions (each deduction is a user-given amount). */
export function settleFull({ frame = '청약철회 전액 환급', base, baseName = '낸 금액', deductions = [], vendorOffer = null, sources = {} }) {
  const inputs = [{ name: baseName, value: base, source: sources.base }];
  for (const d of deductions) inputs.push({ name: d.name || '공제액', value: d.value, source: d.source });
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  if (!isInt(base) || deductions.some((d) => !isInt(d.value))) return withheld(frame, '금액이 정수가 아님', inputs, vendorOffer);
  const total = deductions.reduce((a, d) => a + d.value, 0);
  const formulaText = [won(base), ...deductions.map((d) => `− ${won(d.value)}`)].join(' ') + (deductions.length ? '' : ' (전액)');
  return finish({ frame, formulaText, inputs, num: BigInt(base - total), den: 1n, vendorOffer });
}

/** "환급 불가" / "위약금으로 봄" rows: 기준 환급액 0. */
export function settleZero({ frame = '남은 날 구간표', vendorOffer = null, source }) {
  const inputs = [{ name: '환급 없음(원문 행)', value: 0, source }];
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  return finish({ frame, formulaText: '0 (원문 행: 환급 없음)', inputs, num: 0n, den: 1n, vendorOffer });
}

/**
 * Frame 5: 내용연수 감가. refund = price − price × usedMonths/(lifeYears × 12)
 */
export function settleDepreciation({ price, usedMonths, lifeYears, vendorOffer = null, sources = {} }) {
  const frame = '내용연수 감가';
  const inputs = [
    { name: '구입가', value: price, source: sources.price },
    { name: '사용 월수', value: usedMonths, source: sources.usedMonths },
    { name: '내용연수(년)', value: lifeYears, source: sources.lifeYears },
  ];
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  if (![price, usedMonths, lifeYears].every(isInt) || lifeYears <= 0) return withheld(frame, '값이 정수가 아님', inputs, vendorOffer);
  const life = lifeYears * 12;
  const u = Math.min(usedMonths, life);
  return finish({
    frame,
    formulaText: `${won(price)} − ${won(price)} × ${u}/${life}`,
    inputs,
    num: BigInt(price) * BigInt(life - u),
    den: BigInt(life),
    vendorOffer,
  });
}

/**
 * Pick the bracket that contains `days` (days until the event; 0 = the day itself).
 * bracket: { line, fromDay (far bound, null = open), toDay (near bound, null = 0) }
 */
export function pickBracket(brackets, days) {
  if (!Array.isArray(brackets) || !isInt(days)) return null;
  for (const b of brackets) {
    const far = b.fromDay == null ? Infinity : b.fromDay;
    const near = b.toDay == null ? 0 : b.toDay;
    if (days <= Math.max(far, near) && days >= Math.min(far, near)) return b;
  }
  return null;
}

/** The bracket that starts next as the event approaches (largest far bound below the current near bound). */
export function nextBracket(brackets, days) {
  const mine = pickBracket(brackets, days);
  if (!mine) return null;
  const near = Math.min(mine.fromDay == null ? Infinity : mine.fromDay, mine.toDay == null ? 0 : mine.toDay);
  let best = null;
  for (const b of brackets) {
    if (b === mine) continue;
    const far = Math.max(b.fromDay == null ? -1 : b.fromDay, b.toDay == null ? 0 : b.toDay);
    if (b.fromDay == null && b.toDay == null) continue;
    if (far < near && (!best || far > best.far)) best = { bracket: b, far };
  }
  return best ? { bracket: best.bracket, startsAtDay: best.far, daysFromNow: days - best.far } : null;
}

/**
 * "이미 납부한 교습비 등 − (고지된 1일 교습비 등 × 사용 일수)" rows (독서실).
 * dailyRate and usedDays are user-given values; the formula shape comes from the cited line.
 */
export function settleDailyDeduct({ frame = '이용 비례 공제', base, baseName = '낸 금액', dailyRate, usedDays, vendorOffer = null, sources = {} }) {
  const inputs = [
    { name: baseName, value: base, source: sources.base },
    { name: '고지된 1일 요금', value: dailyRate, source: sources.dailyRate },
    { name: '사용 일수', value: usedDays, source: sources.usedDays },
    { name: '산식(원문 행)', value: '낸 금액 − 1일 요금 × 사용 일수', source: sources.formula },
  ];
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  if (![base, dailyRate, usedDays].every((n) => isInt(n) && n >= 0)) return withheld(frame, '금액 또는 일수가 정수가 아님', inputs, vendorOffer);
  return finish({ frame, formulaText: `${won(base)} − ${won(dailyRate)} × ${usedDays}`, inputs, num: BigInt(base) - BigInt(dailyRate) * BigInt(usedDays), den: 1n, vendorOffer });
}
