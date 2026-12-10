// Step 3: 상위 법령 전수 점검. Code walks all six items; each gets
// '적용 조건 충족' | '해당 없음' | '정보 부족'. Only met / unknown items re-retrieve statute lines (once per item).
// Deterministic and time-boxed: it never blocks the main path. No legal conclusion is asserted.
import { dayDiff } from './edition.js';

const MET = '적용 조건 충족';
const NA = '해당 없음';
const UNK = '정보 부족';

const has = (text, re) => re.test(text);

/** Pure: conditions only (no retrieval). */
export function evaluateLawItems(structured, situation) {
  const s = structured || {};
  const text = `${situation || ''} ${(s.industryCandidates || []).join(' ')}`;
  const sinceContract = dayDiff(s.contractDate, s.cancelDate);
  const out = [];

  // 1. 전자상거래법 청약철회: 온라인 결제 여부, 경과 일수, 제공 개시 여부
  {
    const item = '전자상거래법 청약철회';
    const files = ['law/law-전자상거래법.txt'];
    const anchors = [{ relPath: 'law/law-전자상거래법.txt', quote: '제17조(청약철회등) ①' }, { relPath: 'law/law-전자상거래법.txt', quote: '제17조(청약철회등) ②' }];
    const query = '전자상거래 통신판매 청약철회 7일 이내 용역 디지털콘텐츠 제공 개시';
    // channel (online / on site) is read apart from the payment method: 할부 says nothing about the channel
    const saysOnline = has(situation || '', /(온라인|인터넷|비대면|통신판매|홈페이지|웹사이트|사이트에서|쇼핑몰|앱에서|앱으로|어플|모바일로|전화로\s*(계약|결제|주문|가입))/);
    const saysOnSite = has(situation || '', /(매장|현장|창구|방문해서|직접 가서|지점에서|대면)/);
    const channel = s.paymentMethod === '온라인' ? '온라인' : s.paymentMethod === '현장' ? '현장' : saysOnline && !saysOnSite ? '온라인' : saysOnSite && !saysOnline ? '현장' : '미상';
    if (channel === '현장') out.push({ item, result: NA, reason: '현장 결제로 적혀 있어 통신판매 계약으로 보이지 않음', toConfirm: null });
    else if (channel === '미상') out.push({ item, result: UNK, reason: '결제 방식(온라인 여부)이 상황문에 없음', toConfirm: '온라인(비대면)으로 계약·결제했는지, 계약일부터 며칠 지났는지', files, anchors, query });
    else if (sinceContract == null) out.push({ item, result: UNK, reason: '온라인 결제이나 계약일 또는 통보일이 없어 경과 일수를 셀 수 없음', toConfirm: '계약(또는 계약서 수령·공급 개시)일부터 7일 이내인지, 제공이 시작됐는지', files, anchors, query });
    else if (sinceContract <= 7)
      out.push({
        item, result: MET, reason: `온라인 결제, 계약일부터 ${sinceContract}일째 통보(7일 이내)`,
        toConfirm: s.serviceStarted === false ? '제공이 시작되지 않았다고 적혀 있음. 사업자의 제한 사유 표시 여부 확인' : '용역·디지털콘텐츠 제공이 시작됐는지 확인(시작된 부분은 청약철회가 제한될 수 있음)',
        files, anchors, query,
      });
    else out.push({ item, result: NA, reason: `온라인 결제이나 계약일부터 ${sinceContract}일이 지나 7일 기간 밖(표시·광고와 다른 경우의 기간은 따로 확인)`, toConfirm: null });
  }

  // 2. 방문판매법 계속거래: 1개월 이상 계속 공급 여부
  {
    const item = '방문판매법 계속거래';
    const files = ['law/law-방문판매법.txt', 'law/law-방문판매법-시행령.txt'];
    const anchors = [{ relPath: 'law/law-방문판매법.txt', quote: '제31조(계약의 해지)' }, { relPath: 'law/law-방문판매법.txt', quote: '제32조(계약 해지 또는 해제의 효과와 위약금 등) ①' }];
    const query = '계속거래 1개월 이상 계속하여 재화등을 공급 계약 해지 위약금';
    const longTerm = (Number.isInteger(s.contractDays) && s.contractDays >= 30) || has(text, /(\d+\s*개월|\d+\s*년권|연간|1년|회원권|정기권|구독|수강권|월\s*회비)/);
    const oneOff = !!s.eventDate || has(text, /(예식|웨딩|결혼식|여행|숙박|펜션|호텔|승차권|항공권|예약금|상품권)/);
    if (longTerm && !oneOff) out.push({ item, result: MET, reason: '1개월 이상 계속 공급하는 계약으로 적혀 있음', toConfirm: '중도 해지 시 대금 환급을 제한하거나 위약금을 청구하는 약정이 있는지', files, anchors, query });
    else if (oneOff || (Number.isInteger(s.contractDays) && s.contractDays < 30)) out.push({ item, result: NA, reason: '1개월 이상 계속 공급하는 계약으로 보이지 않음', toConfirm: null });
    else out.push({ item, result: UNK, reason: '계약 기간이 상황문에 없음', toConfirm: '1개월 이상 계속 공급하는 계약인지', files, anchors, query });
  }

  // 3. 계속거래 고시: 대상 업종 여부
  {
    const item = '계속거래 고시';
    const files = ['gosi-continuing/01-별표-위약금.txt', 'gosi-continuing/00-본문.txt'];
    const map = [
      [/(헬스|피트니스|요가|필라테스|\bPT\b|체력단련)/i, '헬스·피트니스업 요가·필라테스업'],
      [/(결혼\s*중개|결혼정보)/, '국내결혼중개업'],
      [/(미용실|미용업|피부\s*관리|네일|에스테틱)/, '미용업'],
      [/(학습지)/, '학습지업'],
      [/(인터넷\s*강의|인강|온라인\s*강의|통신교육)/, '컴퓨터 통신교육업'],
    ];
    const hit = map.find(([re]) => re.test(text));
    if (hit) {
      out.push({
        item, result: MET, reason: `계속거래 고시 별표의 업종 칸(${hit[1]})에 해당할 수 있음`, toConfirm: '고시 별표의 위약금 기준과 약정 위약금 비교',
        files, anchors: [{ relPath: 'gosi-continuing/01-별표-위약금.txt', quote: `위약금 | ${hit[1]}` }, { relPath: 'gosi-continuing/00-본문.txt', quote: '제4조(위약금 청구 기준) ①' }],
        query: `계속거래 위약금 기준 ${hit[1]} 총계약대금`,
      });
    } else out.push({ item, result: NA, reason: '고시 별표의 다섯 업종 칸에 해당하는 말이 상황문에 없음', toConfirm: null });
  }

  // 4. 할부거래법: 할부 여부, 기간·횟수, 금액
  {
    const item = '할부거래법';
    const files = ['law/law-할부거래법.txt', 'law/law-할부거래법-시행령.txt'];
    const anchors = [{ relPath: 'law/law-할부거래법.txt', quote: '제8조(청약의 철회) ①' }, { relPath: 'law/law-할부거래법.txt', quote: '“할부계약”이란' }];
    const query = '할부계약 청약의 철회 항변권 2개월 이상 3회 이상 분할';
    const installment = s.paymentMethod === '할부' || Number.isInteger(s.installmentMonths) || has(text, /\d+\s*개월\s*(무이자\s*)?할부|할부로/);
    if (has(text, /일시불/) && !installment) out.push({ item, result: NA, reason: '일시불 결제로 적혀 있음', toConfirm: null });
    else if (installment) {
      const m = s.installmentMonths;
      if (Number.isInteger(m) && m < 2) out.push({ item, result: NA, reason: `할부 기간 ${m}개월로 적혀 있어 2개월 이상 조건에 못 미침`, toConfirm: null });
      else out.push({ item, result: MET, reason: `할부 결제로 적혀 있음${Number.isInteger(m) ? `(${m}개월)` : ''}`, toConfirm: '2개월 이상·3회 이상 분할인지, 금액 기준(시행령)과 철회·항변 기간에 드는지', files, anchors, query });
    } else if (has(text, /(카드|신용카드)/)) out.push({ item, result: UNK, reason: '카드 결제이나 할부 여부가 상황문에 없음', toConfirm: '할부(2개월 이상, 3회 이상 분할)로 결제했는지', files, anchors, query });
    else out.push({ item, result: NA, reason: '할부 결제라는 말이 상황문에 없음', toConfirm: null });
  }

  // 5. 학원법: 학원·교습소 여부, 교습 경과
  {
    const item = '학원법';
    const files = ['law/law-학원법-시행령-별표4-교습비등반환기준.txt', 'law/law-학원법.txt', 'law/law-학원법-시행령.txt'];
    const anchors = [{ relPath: 'law/law-학원법.txt', quote: '제18조(교습비등의 반환 등) ①' }, { relPath: 'law/law-학원법-시행령-별표4-교습비등반환기준.txt', quote: '3. 제18조제2항제3호의 반환사유에 해당하는 경우' }];
    const query = '학원 교습비등 반환기준 교습 시작 총 교습시간 경과';
    if (has(text, /(학원|교습소|독서실|과외|교습)/)) out.push({ item, result: MET, reason: '학원·교습소·독서실 등 교습 계약으로 적혀 있음', toConfirm: '등록된 학원·교습소인지, 총 교습시간 중 얼마나 지났는지', files, anchors, query });
    else out.push({ item, result: NA, reason: '학원·교습소 계약이라는 말이 상황문에 없음', toConfirm: null });
  }

  // 6. 체육시설법: 체육시설업 여부
  {
    const item = '체육시설법';
    const files = ['law/law-체육시설법-시행령-별표3의2-이용료의반환기준.txt', 'law/law-체육시설법.txt', 'law/law-체육시설법-시행령.txt'];
    const anchors = [{ relPath: 'law/law-체육시설법-시행령-별표3의2-이용료의반환기준.txt', quote: '1. 법 제22조제1항제4호가목에 해당하는 경우 | 나. 이용개시일 이후' }, { relPath: 'law/law-체육시설법.txt', quote: '제22조(체육시설업자의 준수 사항) ①' }];
    const query = '체육시설업 이용료의 반환기준 이용개시일 이후 위약금 이용료의 1/10';
    if (has(text, /(헬스|체육시설|체력단련|수영장|골프\s*연습|테니스|\bPT\b|피트니스|스쿼시|볼링|당구|태권도|체육관|크로스핏|스키)/i))
      out.push({ item, result: MET, reason: '체육시설업으로 볼 수 있는 시설의 이용 계약으로 적혀 있음', toConfirm: '신고·등록된 체육시설업인지', files, anchors, query });
    else if (has(text, /(요가|필라테스)/)) out.push({ item, result: UNK, reason: '요가·필라테스는 체육시설업 해당 여부를 따로 확인해야 함', toConfirm: '체육시설업으로 신고된 시설인지', files, anchors, query });
    else out.push({ item, result: NA, reason: '체육시설 이용 계약이라는 말이 상황문에 없음', toConfirm: null });
  }
  return out;
}

const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

/**
 * deps: { retrieve, getLine, findQuote, getFile }. Never throws.
 * -> lawChecks: [{ item, result, reason, rows: [{relPath, line, text, title}], toConfirm }]
 */
export async function runLawChecks(structured, situation, deps, { timeoutMs = 9000, rowsPerItem = 2, research = true } = {}) {
  let items;
  try {
    items = evaluateLawItems(structured, situation);
  } catch (e) {
    return [];
  }
  const rowOf = (relPath, line) => {
    const text = deps.getLine(relPath, line);
    if (text == null) return null;
    return { relPath, line, text, title: deps.getFile?.(relPath)?.title ?? relPath };
  };
  const anchorRows = (it) => {
    const rows = [];
    for (const a of it.anchors || []) {
      try {
        const n = deps.findQuote(a.relPath, a.quote);
        const r = n ? rowOf(a.relPath, n) : null;
        if (r && !rows.some((x) => x.relPath === r.relPath && x.line === r.line)) rows.push(r);
      } catch {
        /* skip */
      }
    }
    return rows;
  };
  const jobs = items.map(async (it) => {
    const base = { item: it.item, result: it.result, reason: it.reason, rows: [], toConfirm: it.toConfirm ?? null };
    if (it.result === NA) return base;
    let rows = [];
    if (research && deps.retrieve) {
      try {
        const res = await Promise.race([deps.retrieve(it.query, { topK: 8 }), timeout(timeoutMs)]);
        for (const h of res?.hits || []) {
          if (!it.files.includes(h.relPath)) continue;
          for (let n = h.lineStart; n <= h.lineEnd && rows.length < rowsPerItem; n++) {
            if (n <= 2) continue; // header lines
            const r = rowOf(h.relPath, n);
            if (r && !rows.some((x) => x.relPath === r.relPath && x.line === r.line)) rows.push(r);
          }
          if (rows.length >= rowsPerItem) break;
        }
      } catch {
        /* fall through to anchors */
      }
    }
    // anchor lines (known article headings) first, so the cited 조문 is stable; retrieved lines fill the rest
    const merged = [...anchorRows(it)];
    for (const r of rows) if (!merged.some((x) => x.relPath === r.relPath && x.line === r.line)) merged.push(r);
    base.rows = merged.slice(0, Math.max(rowsPerItem, 2));
    return base;
  });
  try {
    return await Promise.all(jobs);
  } catch {
    return items.map((it) => ({ item: it.item, result: it.result, reason: it.reason, rows: [], toConfirm: it.toConfirm ?? null }));
  }
}
