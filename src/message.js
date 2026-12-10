// Step 6: 업체에 보낼 메시지 (Qwen). Input is only what passed the source check and what code computed.
import { chatText } from './qwen.js';
import { won } from './settle.js';
import { mainColumns } from './edition.js';

export const DISCLAIMER = '권고 기준 적용 결과이며 법률 자문이 아님';

const SYSTEM = `당신은 소비자가 업체에 보낼 짧은 메시지를 대신 써 주는 작성기입니다.
규칙:
- 입력으로 받은 "검증된 자료"에 있는 사실, 원문 줄, 금액만 씁니다. 거기에 없는 사실·숫자·조문을 더하지 않습니다. 금액을 다시 계산하지 않습니다.
- 사실과 근거 줄, 금액만 정중하게 씁니다. "위법", "불법", "신고하겠다", "법적 조치", "법정 환급액", "돌려받을 수 있습니다" 같은 판단·위협·단정 표현을 쓰지 않습니다. 금액은 "기준 환급액(공정위 고시 기준)" 또는 입력에 적힌 이름으로 부릅니다.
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
  const basis = (result.rows || []).filter((r) => r.role !== 'law').slice(0, 2);
  if (basis.length) {
    lines.push('[검증된 근거 줄]');
    for (const r of basis) lines.push(rowLine(r));
  }
  if (result.editionNotice?.needsCheck) {
    lines.push('[적용 판 확인 필요] 계약일이 2025-12-18 개정 전이고 해지·예정일이 그 뒤여서, 어느 판을 적용할지 코드가 단정하지 않음. 두 판의 줄과 금액:');
    for (const e of result.editionSettlements || []) {
      const s = e.settlement;
      const amount = s && !s.withheld ? `${s.amountLabel || '기준 환급액'} ${won(s.amount)}원 (식: ${s.formulaText})` : `금액 없음${s?.withheldReason ? `(${s.withheldReason})` : ''}`;
      lines.push(`- ${e.edition === 'current' ? '현행판' : '직전판'} ${e.noticeNo || ''} (시행 ${e.effectiveDate || '?'})${e.row ? ` ${e.row.line}번째 줄: "${mainColumns(e.row.text).slice(0, 220)}"` : ': 해당 줄 없음'} → ${amount}`);
    }
  } else if (result.settlement && !result.settlement.withheld) {
    const s = result.settlement;
    lines.push(`[코드가 계산한 금액] ${s.amountLabel || '기준 환급액'}(공정위 고시 기준) ${won(s.amount)}원, 식: ${s.formulaText}`);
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

const BANNED = [/법정\s*환급액/g, /불법/g, /위법/g, /돌려받을 수 있습니다/g, /신고하겠/g, /법적\s*조치/g];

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
  return sanitizeMessage(`안녕하세요. 계약 해지(취소) 정산과 관련해 공정거래위원회 고시 「소비자분쟁해결기준」의 해당 줄을 확인해 보았습니다.\n${facts}\n${ask}`);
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
