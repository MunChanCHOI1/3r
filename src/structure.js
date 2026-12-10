// Step 1: situation -> variables (Qwen). Day counts are derived in code from the dates.
import { chatJSON } from './qwen.js';
import { deriveDays, isDate } from './edition.js';
import { userNumbers } from './verify.js';

const SYSTEM = `당신은 소비자가 평소 말로 쓴 환불·해지 상황문에서 변수만 뽑는 추출기입니다. 판단, 조언, 계산을 하지 않습니다.
규칙:
- 입력은 상황문 하나뿐입니다. 문장에 없는 값은 null(문자열 칸은 "미상")로 두고 절대 추측하지 않습니다.
- 날짜는 YYYY-MM-DD. 연도가 문장에 없으면 null. 날짜를 계산해서 만들지 않습니다(예: "20일 전에 취소"만 있으면 cancelDate는 null, statedDaysUntilEvent는 20).
- 금액은 원 단위 정수(예: "120만 원" → 1200000).
- 일수·횟수는 문장에 숫자로 직접 적힌 것만 stated* 칸에 넣습니다. 날짜에서 계산하지 않습니다.
- industryCandidates: 가능한 업종을 1~3개. 생활어와 함께 고시 표제에 나올 법한 이름도 섞습니다(예: 헬스장 → "체육시설업", 웨딩홀 → "예식업").
- counterpartyType: 판매자·상대방이 사업자가 아닌 개인(중고거래, 개인 간 양도)이면 "개인", 구매자가 회사·사업 목적(법인 명의, 워크숍·거래처 접대·영업용 구매 등)으로 계약했으면 "사업자 간", 소비자가 사업자와 계약했으면 "사업자", 알 수 없으면 "미상".
- paymentMethod: 매장·창구에서 결제 "현장", 인터넷·앱·전화 등 비대면 결제 "온라인", 할부(2개월 이상 나눠 냄)면 "할부", 알 수 없으면 "미상". 계좌이체만 적혀 있고 대면 여부가 없으면 "미상".
- faultSide: 소비자가 스스로 해지·취소를 통보했고 사업자 쪽 사정이 적혀 있지 않으면 "소비자"(개인 사정·단순 변심 포함). 사업자 쪽 사정(폐업, 이전, 휴업, 계약 불이행, 광고와 다름, 하자)이 적혀 있으면 "사업자", 천재지변·정부 명령·감염병 등은 "불가항력". 누가 왜 해지했는지 전혀 알 수 없을 때만 "미상".
- queries.casual: 사용자의 말투로 쓴 검색 문장. queries.formal: 고시·법령에 나올 법한 용어로 쓴 검색 문장(업종 표제어, "소비자의 책임있는 사유로 인한 계약해제" 같은 분쟁유형, "위약금", "환급" 등).
- 출력은 아래 키를 가진 JSON 객체 하나입니다.

{
 "industryCandidates": ["..."],
 "paymentMethod": "현장|온라인|할부|미상",
 "amountPaid": 실제로 낸 돈(정수|null),
 "totalCost": 계약 총액(예식 총비용, 여행 요금 총액 등. 낸 돈과 같으면 같은 값. 정수|null),
 "deposit": 계약금·예약금(정수|null),
 "vendorOffer": 업체가 돌려주겠다고 제시한 환급액(정수|null. "환불 불가"면 0),
 "vendorPenaltyClaim": 업체가 요구하는 위약금·공제액(정수|null),
 "contractDate": 계약·결제·구매일, "startDate": 이용 개시일, "endDate": 이용 종료일, "cancelDate": 해지·취소 통보일(또는 환불 요청일), "eventDate": 예식일·출발일·숙박일·예약일 등 예정일,
 "statedContractDays": 정수|null, "statedElapsedDays": 정수|null, "statedDaysUntilEvent": 정수|null,
 "totalCount": 계약 횟수(정수|null), "usedCount": 이용 횟수(정수|null),
 "serviceStarted": true|false|null (온라인 강의·콘텐츠·용역의 제공·이용이 시작됐는지. 문장에 없으면 null),
 "installmentMonths": 정수|null,
 "usage": "이용량 요약 또는 미상", "vendorClaim": "업체 주장 요약 또는 미상",
 "faultSide": "소비자|사업자|불가항력|미상",
 "counterpartyType": "사업자|개인|사업자 간|미상",
 "queries": {"casual": "...", "formal": "..."}
}`;

const PAY = ['현장', '온라인', '할부', '미상'];
const PARTY = ['사업자', '개인', '사업자 간', '미상'];
const FAULT = ['소비자', '사업자', '불가항력', '미상'];

const int = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s원]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
const date = (v) => (isDate(v) ? v.trim() : null);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '미상');
const pick = (v, list) => (list.includes(v) ? v : '미상');

/** Pure: model output + situation text -> CaseResult.structured (plus a few extra fields). */
export function normalizeStructured(raw, situation) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const nums = userNumbers(situation);
  // a number the model reports must be something the user wrote; otherwise it is dropped (not guessed)
  const money = (v) => {
    const n = int(v);
    return n != null && (nums.has(n) || n === 0) ? n : null;
  };
  const count = (v) => {
    const n = int(v);
    return n != null && nums.has(n) ? n : null;
  };
  const s = {
    industryCandidates: (Array.isArray(r.industryCandidates) ? r.industryCandidates : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 3),
    paymentMethod: pick(r.paymentMethod, PAY),
    amountPaid: money(r.amountPaid),
    totalCost: money(r.totalCost),
    deposit: money(r.deposit),
    vendorOffer: money(r.vendorOffer),
    vendorPenaltyClaim: money(r.vendorPenaltyClaim),
    contractDate: date(r.contractDate),
    startDate: date(r.startDate),
    endDate: date(r.endDate),
    cancelDate: date(r.cancelDate),
    eventDate: date(r.eventDate),
    contractDays: null,
    elapsedDays: null,
    elapsedDaysAlt: null,
    daysUntilEvent: null,
    totalCount: count(r.totalCount),
    usedCount: count(r.usedCount),
    serviceStarted: typeof r.serviceStarted === 'boolean' ? r.serviceStarted : null,
    installmentMonths: count(r.installmentMonths),
    usage: str(r.usage),
    vendorClaim: str(r.vendorClaim),
    faultSide: pick(r.faultSide, FAULT),
    counterpartyType: pick(r.counterpartyType, PARTY),
    missing: [],
    queries: {
      casual: typeof r.queries?.casual === 'string' && r.queries.casual.trim() ? r.queries.casual.trim() : String(situation).slice(0, 200),
      formal: typeof r.queries?.formal === 'string' && r.queries.formal.trim() ? r.queries.formal.trim() : String(situation).slice(0, 200),
    },
    daySources: {},
  };
  const d = deriveDays({
    startDate: s.startDate,
    endDate: s.endDate,
    cancelDate: s.cancelDate,
    eventDate: s.eventDate,
    stated: { contractDays: count(r.statedContractDays), elapsedDays: count(r.statedElapsedDays), daysUntilEvent: count(r.statedDaysUntilEvent) },
  });
  s.contractDays = d.contractDays;
  s.elapsedDays = d.elapsedDays;
  s.elapsedDaysAlt = d.elapsedDaysAlt;
  s.daysUntilEvent = d.daysUntilEvent;
  s.daySources = d.sources;
  const labels = [
    ['amountPaid', '결제 금액'],
    ['contractDate', '계약일'],
    ['cancelDate', '해지·취소 통보일'],
    ['vendorOffer', '업체 제시액'],
  ];
  for (const [k, label] of labels) if (s[k] == null) s.missing.push(label);
  if (s.paymentMethod === '미상') s.missing.push('결제 방식');
  if (s.counterpartyType === '미상') s.missing.push('상대방이 사업자인지');
  return s;
}

export async function structureCase(situation) {
  const raw = await chatJSON({
    purpose: '상황 구조화',
    system: SYSTEM,
    user: `상황문:\n"""\n${situation}\n"""\n\n위 상황문에서 변수를 뽑아 JSON 객체로만 답하세요.`,
    temperature: 0,
    maxTokens: 4000,
    thinking: false, // honored once qwen.js supports it; ignored otherwise
  });
  return normalizeStructured(raw, situation);
}

/** When the model is unreachable: nothing guessed, the text itself is the query. */
export function fallbackStructured(situation) {
  return normalizeStructured({}, situation);
}
