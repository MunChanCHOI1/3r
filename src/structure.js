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
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '미상');
const pick = (v, list) => (list.includes(v) ? v : '미상');

const pad2 = (x) => String(x).padStart(2, '0');

/**
 * What the user wrote, by unit. amounts: numbers attached to 원 / 만 / 억 ("120만 원", "1,200,000원", "56만").
 * days: digits right before 일 that are not the day of a date. counts: before 회/번. months: before 개월.
 * dates: YYYY-MM-DD for every date whose year, month and day are all written (a month-day without a year
 * takes the year only when the text writes exactly one year; relative expressions produce nothing).
 */
export function userUnits(text) {
  const s = String(text ?? '').normalize('NFKC');
  const amounts = new Set();
  const NUM = '\\d[\\d,]*(?:\\.\\d+)?';
  const expr = new RegExp(`((?:${NUM}\\s*(?:억|만|천|백)\\s*)*${NUM}\\s*(?:억|만|천|백)?)\\s*원`, 'g');
  const big = new RegExp(`${NUM}\\s*(?:억|만)(?:\\s*${NUM}\\s*(?:만|천|백))*`, 'g');
  for (const re of [expr, big]) {
    let m;
    while ((m = re.exec(s))) {
      const vals = [...userNumbers(m[1] ?? m[0])];
      if (vals.length) amounts.add(Math.max(...vals));
    }
  }
  const days = new Set();
  for (const m of s.matchAll(/(\d+)\s*일(?!\s*(?:부|자\s))/g)) {
    const before = s.slice(Math.max(0, m.index - 4), m.index);
    if (/[월./-]\s*$/.test(before)) continue; // the day of a date
    days.add(Number(m[1]));
  }
  const counts = new Set([...s.matchAll(/(\d+)\s*(?:회|번)/g)].map((m) => Number(m[1])));
  const months = new Set([...s.matchAll(/(\d+)\s*개월/g)].map((m) => Number(m[1])));
  const dates = new Set();
  const add = (y, mo, d) => {
    const yy = Number(y) < 100 ? 2000 + Number(y) : Number(y);
    const iso = `${yy}-${pad2(mo)}-${pad2(d)}`;
    if (isDate(iso)) dates.add(iso);
  };
  const years = [...s.matchAll(/(\d{4})\s*(?:년|[-./]\s*\d{1,2}\s*[-./])|(?<!\d)(\d{2})\s*년/g)].map((m) => ({ at: m.index, y: m[1] ?? m[2] }));
  for (const m of s.matchAll(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/g)) add(m[1], m[2], m[3]);
  for (const m of s.matchAll(/(?<!\d)(\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) add(m[1], m[2], m[3]);
  for (const m of s.matchAll(/(?<![\d년]\s?)(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) {
    // a month-day without its own year takes a year only when the text writes exactly one year
    const distinct = [...new Set(years.map((y) => (Number(y.y) < 100 ? 2000 + Number(y.y) : Number(y.y))))];
    if (distinct.length === 1) add(distinct[0], m[1], m[2]);
  }
  const zeroOffer = /(환불|환급|반환)[^.。\n]{0,12}(불가|안\s*된|안\s*돼|안된|못|없|거부|거절)|한\s*푼도|(?<![\d,])0\s*원|못\s*돌려|돌려줄 수 없/.test(s);
  return { amounts, days, counts, months, dates, zeroOffer };
}

/** Pure: model output + situation text -> CaseResult.structured (plus a few extra fields). */
export function normalizeStructured(raw, situation) {
  const r = raw && typeof raw === 'object' ? raw : {};
  // a value the model reports must be written by the user WITH ITS UNIT; otherwise it is dropped (not guessed)
  const U = userUnits(situation);
  const dropped = [];
  const keep = (set, label, v) => {
    if (v == null || v === '') return null;
    const n = int(v);
    if (n != null && set.has(n)) return n;
    dropped.push(label);
    return null;
  };
  const money = (v, label = '금액') => {
    if (int(v) === 0) return U.zeroOffer ? 0 : (dropped.push(label), null);
    return keep(U.amounts, label, v);
  };
  const days = (v, label) => keep(U.days, label, v);
  const times = (v, label) => keep(U.counts, label, v);
  const months = (v, label) => keep(U.months, label, v);
  const date = (v, label) => {
    if (v == null || v === '') return null;
    if (isDate(v) && U.dates.has(String(v).trim())) return String(v).trim();
    dropped.push(label);
    return null;
  };
  const s = {
    industryCandidates: (Array.isArray(r.industryCandidates) ? r.industryCandidates : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 3),
    paymentMethod: pick(r.paymentMethod, PAY),
    amountPaid: money(r.amountPaid, '결제 금액'),
    totalCost: money(r.totalCost, '계약 총액'),
    deposit: money(r.deposit, '계약금'),
    vendorOffer: money(r.vendorOffer, '업체 제시액'),
    vendorPenaltyClaim: money(r.vendorPenaltyClaim, '업체 청구액'),
    contractDate: date(r.contractDate, '계약일'),
    startDate: date(r.startDate, '이용 개시일'),
    endDate: date(r.endDate, '이용 종료일'),
    cancelDate: date(r.cancelDate, '해지·취소 통보일'),
    eventDate: date(r.eventDate, '예정일'),
    contractDays: null,
    elapsedDays: null,
    elapsedDaysAlt: null,
    daysUntilEvent: null,
    totalCount: times(r.totalCount, '계약 횟수'),
    usedCount: times(r.usedCount, '이용 횟수'),
    serviceStarted: typeof r.serviceStarted === 'boolean' ? r.serviceStarted : null,
    installmentMonths: months(r.installmentMonths, '할부 개월 수'),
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
    stated: { contractDays: days(r.statedContractDays, '계약 일수'), elapsedDays: days(r.statedElapsedDays, '경과 일수'), daysUntilEvent: days(r.statedDaysUntilEvent, '예정일까지 남은 일수') },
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
  // values the model gave that are not in the text with their unit (e.g. a date made from "두 달 뒤")
  for (const label of dropped) if (!s.missing.includes(label)) s.missing.push(label);
  s.droppedValues = dropped;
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
