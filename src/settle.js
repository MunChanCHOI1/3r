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
  if (r.kind === 'fraction') {
    if (s.includes(`${n}/${d}`) || s.includes(`${d}분의${n}`)) return true;
    return tokens.includes(`${n}/${d}`);
  }
  // percent: "40%" literally, or "100분의 40"
  const p = r.display.replace('%', '');
  const re = new RegExp(`(^|[^0-9.])${p.replace('.', '\\.')}%`);
  if (re.test(s)) return true;
  if (s.includes(`100분의${p}`)) return true;
  return false;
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
const hasSource = (s) => !!s && (s.type === 'user' || s.type === 'derived' || (s.type === 'line' && s.relPath && isInt(s.line)));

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
export function settleRatio({ frame = '남은 날 구간표', base, baseName = '기준 금액', ratio, mode = 'refund', vendorOffer = null, vendorOfferIsPenalty = null, sources = {} }) {
  const r = parseRatio(ratio);
  const inputs = [
    { name: baseName, value: base, source: sources.base },
    { name: mode === 'deduct' ? '공제 비율' : mode === 'penalty' ? '위약금 비율' : '환급 비율', value: r ? r.display : null, source: sources.ratio },
  ];
  const bad = checkInputs(frame, inputs, vendorOffer);
  if (bad) return bad;
  if (!isInt(base) || base < 0) return withheld(frame, '기준 금액이 정수가 아님', inputs, vendorOffer);
  const B = BigInt(base);
  const num = mode === 'deduct' ? B * (r.den - r.num) : B * r.num;
  const formulaText = mode === 'deduct' ? `${won(base)} − ${won(base)} × ${r.display}` : `${won(base)} × ${r.display}`;
  const isPenalty = mode === 'penalty';
  return finish({
    frame,
    formulaText,
    inputs,
    num,
    den: r.den,
    vendorOffer,
    amountLabel: isPenalty ? '기준 위약금' : '기준 환급액',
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
