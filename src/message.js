// Step 6: 업체에 보낼 메시지 (Qwen). Input is only what passed the source check and what code computed.
import { chatText } from './qwen.js';
import { won } from './settle.js';
import { mainColumns } from './edition.js';
import { userUnits } from './structure.js';

export const DISCLAIMER = '권고 기준 적용 결과이며 법률 자문이 아님';

const SYSTEM = `당신은 소비자가 업체에 보낼 짧은 메시지를 대신 써 주는 작성기입니다.
규칙:
- 입력으로 받은 "검증된 자료"에 있는 사실, 원문 줄, 금액만 씁니다. 거기에 없는 사실·숫자·조문을 더하지 않습니다. 금액을 다시 계산하지 않습니다.
- 사실과 근거 줄, 금액만 정중하게 씁니다. "위법", "불법", "신고하겠다", "법적 조치", "법정 환급액", "돌려받을 수 있습니다" 같은 판단·위협·단정 표현을 쓰지 않습니다. 금액은 입력에 적힌 이름 그대로 부릅니다(고시 줄이면 "기준 환급액(공정위 고시 기준)"·"기준 위약금(공정위 고시 기준)", 법령 줄이면 "법령상 반환 기준").
- 근거는 고시 이름·번호·시행일과 원문 줄 1~2개를 따옴표로 그대로 옮깁니다.
- "적용 판 확인 필요"인 경우에는 한 금액을 주장하지 않고, 두 판의 줄과 판별 금액을 나란히 적은 뒤 업체가 어느 판을 적용했는지와 그 근거를 물어봅니다.
- 한국어 존댓말, 5~7문장(법령 점검 내용은 넣더라도 한 문장), 머리말·서명 자리 표시 없이 본문만. 한자와 마크다운 기호(#, **)를 쓰지 않습니다.
- 마지막 줄은 정확히 "※ ${DISCLAIMER}" 입니다.`;

const rowLine = (r) => `- ${r.title ? r.title + ' ' : ''}${r.noticeNo || ''}${r.effectiveDate ? ` (시행 ${r.effectiveDate})` : ''} ${r.relPath.split('/').pop()} ${r.line}번째 줄: "${mainColumns(r.text).slice(0, 260)}"`;

/** Pure: the verified material handed to the model (also used as the fallback message body). */
export function messageFacts(result) {
  const lines = [];
  const st = result.structured || {};
  lines.push(`[사건] 업종 후보: ${(st.industryCandidates || []).join(', ') || '미상'} / 계약일 ${st.contractDate || '미상'} / 통보일 ${st.cancelDate || '미상'}${st.eventDate ? ` / 예정일 ${st.eventDate}` : ''}`);
  if (st.vendorClaim && st.vendorClaim !== '미상') lines.push(`[업체 주장(사용자가 적은 내용)] ${st.vendorClaim}`);
  const isLaw = result.basis?.type === 'law' || result.settlement?.basisType === 'law';
  const isBasis = (r) => result.basis && r.relPath === result.basis.relPath && r.line === result.basis.line;
  const basis = (result.rows || []).filter((r) => r.role !== 'law' || isBasis(r)).slice(0, 2);
  const nameOf = (s, law = isLaw) => (law ? '법령상 반환 기준' : `${s?.amountLabel || '기준 환급액'}(공정위 고시 기준)`);
  if (basis.length) {
    lines.push('[검증된 근거 줄]');
    for (const r of basis) lines.push(rowLine(r));
  }
  if (result.editionNotice?.needsCheck) {
    lines.push('[적용 판 확인 필요] 계약일이 2025-12-18 개정 전이고 해지·예정일이 그 뒤여서, 어느 판을 적용할지 코드가 단정하지 않음. 두 판의 줄과 금액:');
    for (const e of result.editionSettlements || []) {
      const s = e.settlement;
      const amount = s && !s.withheld ? `${nameOf(s, false)} ${won(s.amount)}원 (식: ${s.formulaText})` : `금액 없음${s?.withheldReason ? `(${s.withheldReason})` : ''}`;
      lines.push(`- ${e.edition === 'current' ? '현행판' : '직전판'} ${e.noticeNo || ''} (시행 ${e.effectiveDate || '?'})${e.row ? ` ${e.row.line}번째 줄: "${mainColumns(e.row.text).slice(0, 220)}"` : ': 해당 줄 없음'} → ${amount}`);
    }
  } else if (result.settlement && !result.settlement.withheld) {
    const s = result.settlement;
    lines.push(`[코드가 계산한 금액] ${nameOf(s)} ${won(s.amount)}원, 식: ${s.formulaText}`);
    if (s.amountAlt != null) lines.push(`- 다른 값: ${won(s.amountAlt)}원 (${s.altNote})`);
    if (s.vendorOffer != null) lines.push(`- 업체 ${s.amountLabel === '기준 위약금' ? '청구액' : '제시액'} ${won(s.vendorOffer)}원, 차이 ${won(Math.abs(s.difference))}원`);
  } else {
    lines.push('[금액] 계산하지 않음. 근거 줄만 제시');
  }
  const laws = (result.lawChecks || []).filter((l) => l.result === '적용 조건 충족').slice(0, 1);
  if (laws.length) {
    lines.push('[함께 확인할 법령(코드 점검 결과, 단정하지 않음)]');
    for (const l of laws) lines.push(`- ${l.item}: ${l.reason}${l.toConfirm ? ` / 확인할 것: ${l.toConfirm}` : ''}`);
  }
  return lines.join('\n');
}

const BANNED = [/법정\s*환급액/g, /불법/g, /위법/g, /돌려받을 수 있습니다/g, /신고하겠/g, /신고할/g, /고소/g, /고발/g, /소송/g, /법적\s*조치/g, /확정적으로/g, /반드시\s*(돌려|환급|반환)/g];
const FOREIGN = /[\u2E80-\u2FDF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u0370-\u03FF\u0400-\u04FF\u0590-\u06FF\u0E00-\u0E7F]/gu;
const percents = (s) => new Set([...String(s).normalize('NFKC').matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => m[1]));

/**
 * Pure: what is wrong with a model-written message. Every KRW amount, percent and date in it must be one
 * that appears in the verified material (`facts`); no forbidden phrase; no Hanja or other non-Korean script.
 */
/** Pure: verified amount per role, from the CaseResult. */
export function messageRoles(result) {
  const roles = { base: new Set(), offer: new Set(), diff: new Set() };
  const add = (s) => {
    if (!s || s.withheld) return;
    if (s.amount != null) roles.base.add(s.amount);
    if (s.vendorOffer != null) roles.offer.add(s.vendorOffer);
    if (s.difference != null) roles.diff.add(Math.abs(s.difference));
  };
  if (result?.editionNotice?.needsCheck) for (const e of result.editionSettlements || []) add(e.settlement);
  else add(result?.settlement);
  return roles;
}

const ROLE_RES = [
  ['base', /기준\s*(?:환급액|위약금)|반환\s*기준|환급\s*기준액/g],
  ['offer', /업체\s*(?:제시액|청구액)|제시\s*(?:하신|한)?\s*금액|제시액|청구액/g],
  ['diff', /차이/g],
];
const ANY_ROLE = /기준\s*(?:환급액|위약금)|반환\s*기준|환급\s*기준액|업체\s*(?:제시액|청구액)|제시\s*(?:하신|한)?\s*금액|제시액|청구액|차이/;
const MONEY = /((?:\d[\d,]*(?:\.\d+)?\s*(?:억|만|천|백)\s*)*\d[\d,]*(?:\.\d+)?\s*(?:억|만|천|백)?)\s*원/;

/**
 * Pure: amount expressions code cannot normalise (Korean numerals, KRW/₩, bare 4+ digit numbers absent from the
 * facts) and role words attached to a number other than the verified one for that role.
 */
export function amountRoleProblems(body, facts, roles) {
  const problems = [];
  const s = String(body ?? '').normalize('NFKC');
  const kn = s.match(/(?<![\d,.])[일이삼사오육칠팔구십백천만억]*[십백천만억]\s*원/);
  if (kn) problems.push(`정규화할 수 없는 금액 표현 "${kn[0]}"`);
  if (/KRW|₩|\bwon\b/i.test(s)) problems.push('원화 기호·영문 금액 표현');
  const factTokens = new Set((String(facts ?? '').normalize('NFKC').match(/\d[\d,]*/g) || []).map((t) => t.replace(/,/g, '')));
  for (const t of s.match(/\d[\d,]*/g) || []) {
    const n = t.replace(/,/g, '');
    if (n.length >= 4 && !factTokens.has(n)) problems.push(`검증되지 않은 숫자 ${t}`);
  }
  if (roles) {
    for (const [role, re] of ROLE_RES) {
      for (const m of s.matchAll(new RegExp(re.source, 'g'))) {
        let tail = s.slice(m.index + m[0].length, m.index + m[0].length + 30);
        const next = tail.search(ANY_ROLE);
        if (next >= 0) tail = tail.slice(0, next);
        const a = tail.match(MONEY);
        if (!a) continue;
        const v = [...userUnits(a[0]).amounts][0];
        if (v != null && !roles[role].has(v)) problems.push(`"${m[0]}"에 붙은 금액 ${won(v)}원이 검증된 값이 아님`);
      }
    }
  }
  return problems;
}

export function messageProblems(text, facts, roles = null) {
  const problems = [];
  const body = String(text || '').replace(/※\s*권고 기준 적용 결과이며 법률 자문이 아님\.?\s*$/u, '');
  problems.push(...amountRoleProblems(body, facts, roles));
  const ok = userUnits(facts);
  const got = userUnits(body);
  for (const a of got.amounts) if (!ok.amounts.has(a)) problems.push(`검증되지 않은 금액 ${won(a)}원`);
  for (const d of got.dates) if (!ok.dates.has(d)) problems.push(`검증되지 않은 날짜 ${d}`);
  const okPct = percents(facts);
  for (const p of percents(body)) if (!okPct.has(p)) problems.push(`검증되지 않은 비율 ${p}%`);
  for (const re of BANNED) {
    re.lastIndex = 0;
    const m = re.exec(body);
    if (m) problems.push(`금지 표현 "${m[0]}"`);
  }
  const factChars = new Set(String(facts || ''));
  const foreign = [...new Set(body.match(FOREIGN) || [])].filter((ch) => !factChars.has(ch));
  if (foreign.length) problems.push(`한글이 아닌 문자 ${foreign.slice(0, 5).join('')}`);
  if (body.trim().length < 20) problems.push('본문이 비어 있음');
  return problems;
}

/** Pure: wording rules enforced in code after the model writes. */
export function sanitizeMessage(text) {
  let t = String(text || '').replace(/\r/g, '').replace(/^\s*```[a-z]*\s*|\s*```\s*$/g, '').replace(/\*\*/g, '').trim();
  t = t
    .split('\n')
    .filter((line) => !BANNED.some((re) => ((re.lastIndex = 0), re.test(line))))
    .join('\n')
    .trim();
  t = t.replace(/\n*※?\s*권고 기준 적용 결과이며 법률 자문이 아님\.?\s*$/u, '').trim();
  return `${t}\n\n※ ${DISCLAIMER}`;
}

/** Message without a model call (used when Qwen is unreachable). */
export function fallbackMessage(result) {
  const facts = messageFacts(result)
    .split('\n')
    .filter((l) => !l.startsWith('[사건]') && !l.startsWith('[업체 주장'))
    .join('\n');
  const ask = result.editionNotice?.needsCheck ? '어느 판의 기준을 적용하셨는지와 그 근거를 알려 주시기 바랍니다.' : '위 기준과 제시하신 금액이 다른 이유를 알려 주시기 바랍니다.';
  const isLaw = result.basis?.type === 'law' || result.settlement?.basisType === 'law';
  const head = isLaw ? '안녕하세요. 계약 해지(취소) 정산과 관련해 관련 법령의 해당 조문을 확인해 보았습니다.' : '안녕하세요. 계약 해지(취소) 정산과 관련해 공정거래위원회 고시 「소비자분쟁해결기준」의 해당 줄을 확인해 보았습니다.';
  return sanitizeMessage(`${head}\n${facts}\n${ask}`);
}

/**
 * Model text -> checked in code -> one retry -> fixed template built from the verified rows and amounts.
 * `chat` is injectable for tests. -> { message, mode: 'model' | 'model-retry' | 'template', problems }
 */
export async function writeMessageChecked(result, { chat = chatText } = {}) {
  const facts = messageFacts(result);
  let problems = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    let text;
    try {
      text = await chat({
        purpose: attempt ? '업체 메시지 재작성' : '업체 메시지 작성',
        system: SYSTEM,
        user: `[검증된 자료 — 이 안의 내용만 사용]\n${facts}\n\n위 자료만으로 업체에 보낼 메시지 본문을 쓰세요.${attempt ? `\n\n앞서 쓴 글은 다음 문제로 버려졌습니다: ${problems.join(', ')}. 자료에 있는 금액·비율·날짜만 그대로 쓰고, 한글만 쓰세요.` : ''}`,
        temperature: 0,
        maxTokens: 3000,
        thinking: false,
      });
    } catch (e) {
      problems = [`모델 호출 실패: ${String(e?.message || e).slice(0, 80)}`];
      break;
    }
    // checked before any line is dropped: a forbidden phrase is a failure, not something to trim
    problems = messageProblems(text, facts, messageRoles(result));
    if (!problems.length) return { message: sanitizeMessage(text), mode: attempt ? 'model-retry' : 'model', problems: [] };
  }
  return { message: fallbackMessage(result), mode: 'template', problems };
}

export async function writeMessage(result) {
  const facts = messageFacts(result);
  const text = await chatText({
    purpose: '업체 메시지 작성',
    system: SYSTEM,
    user: `[검증된 자료 — 이 안의 내용만 사용]\n${facts}\n\n위 자료만으로 업체에 보낼 메시지 본문을 쓰세요.`,
    temperature: 0,
    maxTokens: 3000,
    thinking: false, // honored once qwen.js supports it; ignored otherwise
  });
  return sanitizeMessage(text);
}
