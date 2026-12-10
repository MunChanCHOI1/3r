// 3R HTTP server (node:http, static files + SSE API).
// Written so it starts under either module type: only dynamic import() is used.
// Modes: USE_MOCK=1 replays fixtures; USE_MOCK=0 forces the real pipeline;
// unset = real pipeline when src/pipeline.js imports, otherwise fixtures (the UI shows a badge).
(async () => {
  const http = await import('node:http');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const net = await import('node:net');
  const crypto = await import('node:crypto');
  const { pathToFileURL } = await import('node:url');

  const ROOT = path.dirname(path.resolve(process.argv[1]));
  const PUBLIC = path.join(ROOT, 'public');
  const DATA = path.resolve(process.env.REFUND_DATA_DIR || path.join(ROOT, 'data'));
  const PORT = Number(process.env.PORT || 5178);
  const HOST = process.env.HOST || '127.0.0.1';
  const FORCE = process.env.USE_MOCK === '1' ? 'mock' : process.env.USE_MOCK === '0' ? 'real' : null;
  const REVISION = '2025-12-18';

  const results = new Map(); // caseId -> CaseResult (last 30)
  const mockIds = new Set();
  const remember = (r) => {
    if (!r || !r.id) return;
    results.set(r.id, r);
    while (results.size > 30) results.delete(results.keys().next().value);
  };

  // ---------- lazy real modules ----------
  const importSrc = (name) => import(pathToFileURL(path.join(ROOT, 'src', name)).href);
  let pipelineErr = null;
  async function loadPipeline() {
    try {
      const m = await importSrc('pipeline.js');
      if (typeof m.runCase !== 'function') throw new Error('runCase가 없습니다');
      pipelineErr = null;
      return m;
    } catch (e) {
      pipelineErr = e;
      return null;
    }
  }
  async function loadCalllog() {
    try { return await importSrc('calllog.js'); } catch { return null; }
  }
  async function currentMode() {
    if (FORCE === 'mock') return 'mock';
    const p = fs.existsSync(path.join(ROOT, 'src', 'pipeline.js')) ? await loadPipeline() : null;
    if (p) return 'real';
    return FORCE === 'real' ? 'real' : 'mock';
  }

  // ---------- examples ----------
  const EXAMPLES = [
    { id: 'gym', label: '헬스장 해지',
      situation: '헬스장 1년권을 2026년 10월 10일에 120만 원에 현장 결제했고(이용 기간 2026-10-10~2027-10-09, 365일) 61일 이용 후 2026년 12월 10일에 해지를 통보했습니다. 업체는 할인가 계약이라 정가로 빼고 위약금 20%를 떼면 56만 원이라고 합니다.' },
    { id: 'wedding', label: '개정 전후에 걸친 예식장 계약',
      situation: '2025년 11월 20일에 예식장을 계약하고 총비용 800만 원을 모두 냈습니다. 예식일은 2026년 12월 30일인데, 제 사정으로 2026년 12월 10일에 취소를 통보했습니다. 예식장은 위약금이 얼마인지 말이 계속 바뀝니다.' },
    { id: 'course', label: '온라인 강의',
      situation: '12월 5일에 온라인 강의 6개월 수강권을 33만 원에 인터넷으로 카드 결제했습니다. 12월 10일에 환불을 요청했는데 업체는 "결제 후에는 환불이 안 된다"고 합니다.' },
    { id: 'private', label: '개인 간 중고거래',
      situation: '중고거래 앱에서 개인 판매자에게 중고 노트북을 45만 원에 직거래로 샀습니다. 집에 와서 보니 마음이 바뀌어 환불해 달라고 했는데 거절당했습니다.' },
  ];

  // short requests (the connected folder supplies the facts) come from examples/index.json
  function loadExamples() {
    const long = EXAMPLES.filter((e) => e.id === 'private' || e.id === 'gym').map((e) => ({ ...e, group: 'long', useMyData: false, label: e.id === 'gym' ? '헬스장 (날짜·금액을 모두 적은 글)' : e.label }));
    let short = [];
    try {
      const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'index.json'), 'utf8'));
      const LABEL = { gym: '헬스장 환급', wedding: '웨딩홀 취소 위약금' };
      short = (j.requests || []).filter((r) => r && r.request).map((r) => ({ id: 'short-' + r.id, label: LABEL[r.id] || r.id, situation: String(r.request), group: 'short', useMyData: true }));
    } catch { /* index.json missing: long examples only */ }
    return [...short, ...long];
  }

  // ---------- connected personal folder (names only, never contents) ----------
  const myIndex = { state: 'off', files: null, how: null, ms: null, error: null };
  async function prepareMyData() {
    if (FORCE === 'mock') return;
    myIndex.state = 'preparing';
    try {
      const m = await importSrc('mydata.js');
      const out = await m.ensureMyWorkspace();
      myIndex.state = out && out.ok ? 'ready' : 'error';
      myIndex.how = out ? out.how : null; myIndex.ms = out ? out.ms : null; myIndex.files = out ? out.files ?? null : null;
      myIndex.error = out && !out.ok ? plain(out.error || '색인을 준비하지 못했습니다') : null;
      console.log('[mydata] 내 자료 색인 ' + (myIndex.state === 'ready' ? '준비 완료' : '준비 실패') + (myIndex.how ? ' (' + myIndex.how + ')' : ''));
    } catch (e) {
      myIndex.state = 'error'; myIndex.error = plain(e);
      console.error('[mydata] 내 자료 색인 준비 실패:', plain(e));
    }
  }
  async function handleMyData(res) {
    let files = [], label = 'examples/my-files', error = null;
    try {
      const m = await importSrc('mydata.js');
      files = m.listMyFiles();
      const rel = path.relative(ROOT, m.MY_DATA_DIR).split(path.sep).join('/');
      label = rel && !rel.startsWith('..') ? rel : path.basename(m.MY_DATA_DIR);
    } catch (e) { error = plain(e); }
    const groups = new Map();
    for (const x of files) {
      const parts = String(x.relPath).split('/');
      const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '(폴더 바로 아래)';
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push({ name: x.name, kind: x.kind || null });
    }
    sendJSON(res, 200, { connected: files.length > 0, pathLabel: label, fileCount: files.length,
      folders: [...groups].map(([folder, list]) => ({ folder, files: list })),
      index: { state: myIndex.state, how: myIndex.how, error: myIndex.error }, error });
  }

  // ---------- mock fixtures (row text is read from data/ so it is verbatim) ----------
  const fileCache = new Map();
  function readData(relPath) {
    if (!fileCache.has(relPath)) {
      const lines = fs.readFileSync(path.join(DATA, relPath), 'utf8').replace(/^﻿/, '').split(/\r?\n/);
      const head = (lines[0] || '').split(' / ').map((s) => s.trim());
      const d = /(\d{4})-(\d{2})-(\d{2})/.exec(head[2] || '');
      const edition = relPath.startsWith('gosi-2025-14/') ? 'current' : relPath.startsWith('gosi-2024-32/') ? 'previous'
        : relPath.startsWith('law/') ? 'law' : 'continuing';
      fileCache.set(relPath, { lines, title: head[0] || relPath, noticeNo: head[1] || null, effectiveDate: d ? d[0] : null, edition });
    }
    return fileCache.get(relPath);
  }
  function srcRow(relPath, line, extra = {}) {
    const f = readData(relPath);
    return { relPath, line, text: f.lines[line - 1] ?? '', title: f.title, noticeNo: f.noticeNo, effectiveDate: f.effectiveDate, edition: f.edition, ...extra };
  }
  const GYM = 'gosi-2025-14/b2-042-체육시설업-레저용역업-할인회원권업.txt';
  const WED_CUR = 'gosi-2025-14/b2-028-예식업.txt';
  const WED_PREV = 'gosi-2024-32/b2-028-예식업.txt';
  const L_EC = 'law/law-전자상거래법.txt';
  const L_DOOR = 'law/law-방문판매법.txt';
  const L_GYM = 'law/law-체육시설법-시행령-별표3의2-이용료의반환기준.txt';
  const G_CONT = 'gosi-continuing/01-별표-위약금.txt';
  const DISCLAIMER = '권고 기준 적용 결과이며 법률 자문이 아님';
  const CHECKLIST = [
    { item: '계약서 또는 약관(계약일, 기간, 금액이 보이는 면)', official: true },
    { item: '결제 영수증·카드 전표·이체 내역', official: true },
    { item: '해지(취소) 통보 기록: 문자, 메신저, 통화 일시', official: true },
    { item: '업체가 제시한 환급액과 사유가 적힌 답장', official: true },
    { item: '이 화면의 기준 대조표와 계산 내역(참고 자료)', official: false },
  ];
  const lawItems = (over) => ['전자상거래법 청약철회', '방문판매법 계속거래', '계속거래 고시', '할부거래법', '학원법', '체육시설법']
    .map((item) => ({ item, result: '해당 없음', reason: '상황문에 이 항목의 적용 조건이 없습니다.', rows: [], toConfirm: null, ...(over[item] || {}) }));
  const lawRow = (relPath, line) => { const r = srcRow(relPath, line); return { relPath, line, text: r.text, title: r.title }; };
  const base = (situation) => ({
    id: 'case-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    startedAt: new Date().toISOString(), ms: 0, situation,
    editionNotice: { revisionDate: REVISION, contractBeforeRevision: false, straddle: false, rowsDiffer: null, needsCheck: false, label: null },
    rows: [], settlement: null, editionSettlements: [], sideBySide: null, scenarios: [], message: null,
    checklist: CHECKLIST, discarded: { quotes: 0, numbers: 0, notes: [] },
    indexInfo: { noticeNo: '제2025-14호', effectiveDate: REVISION, collectedAt: '2026-12-08' },
    disclaimer: DISCLAIMER, callSeqRange: [0, 0],
  });

  function mockGym(situation) {
    return { ...base(situation),
      structured: { industryCandidates: ['체육시설업(헬스장)'], paymentMethod: '현장', amountPaid: 1200000, vendorOffer: 560000,
        contractDate: '2026-10-10', startDate: '2026-10-10', cancelDate: '2026-12-10', eventDate: null,
        contractDays: 365, elapsedDays: 61, daysUntilEvent: null, usage: '이용 개시 후 61일 경과',
        vendorClaim: '할인가 계약이라 정가로 차감하고 위약금 20% 공제', counterpartyType: '사업자', missing: [],
        queries: { casual: '헬스장 1년권 중도 해지 환불', formal: '체육시설업 소비자의 책임있는 사유 계약해제 이용개시일 이후 반환금액' } },
      status: '적용 가능', statusReason: '체육시설업 표의 소비자 사유 해제·이용개시일 이후·기간 계약 행이 상황과 대응합니다.',
      rows: [
        srcRow(GYM, 10, { badge: '권고 고시', verdict: '해당', role: 'basis', reason: '소비자 사유 해지, 이용개시일 이후, 이용 기간으로 정한 계약' }),
        srcRow(GYM, 13, { badge: '권고 고시', verdict: '해당', role: 'definition', reason: '체력단련장이 체육시설업에 포함됨' }),
        srcRow(L_GYM, 5, { badge: '법령', verdict: '조건부', role: 'law', reason: '체육시설업 등록·신고 시설일 때 같은 산식의 법령상 반환 기준' }),
      ],
      settlement: { frame: '이용 비례 공제',
        formulaText: '1,200,000 − 1,200,000 × 61/365 − 1,200,000 × 1/10',
        inputs: [
          { name: '이용료(계약 시 납부한 총 금액)', value: 1200000, source: { type: 'user' } },
          { name: '계약상 이용 기간(일수)', value: 365, source: { type: 'user' } },
          { name: '이미 경과한 기간(일수)', value: 61, source: { type: 'derived', from: '개시일 2026-10-10 ~ 해지 통보일 2026-12-10' } },
          { name: '위약금 비율', value: '1/10', source: { type: 'line', relPath: GYM, line: 10 } },
          { name: '위약금', value: 120000, source: { type: 'derived', from: '이용료 × 1/10' } },
        ],
        amount: 879452, amountAlt: null, altNote: '원 미만 처리 방식은 원문에 없습니다. 버림과 반올림이 같은 값입니다.',
        vendorOffer: 560000, difference: 319452, withheld: false, withheldReason: null },
      lawChecks: lawItems({
        '방문판매법 계속거래': { result: '적용 조건 충족', reason: '1개월 이상 계속 공급되는 계약입니다.', rows: [lawRow(L_DOOR, 10), lawRow(L_DOOR, 11)], toConfirm: '다른 법률에 별도 규정이 있는지' },
        '계속거래 고시': { result: '적용 조건 충족', reason: '헬스·피트니스업이 별표의 대상 업종입니다.', rows: [lawRow(G_CONT, 8)], toConfirm: null },
        '할부거래법': { result: '해당 없음', reason: '현장 일시 결제로 적혀 있습니다.' },
        '체육시설법': { result: '정보 부족', reason: '체육시설업으로 등록·신고된 시설인지 상황문에 없습니다.', rows: [lawRow(L_GYM, 5), lawRow(L_GYM, 11)], toConfirm: '시설의 체육시설업 등록·신고 여부' },
      }),
      message: '안녕하세요. 2026-10-10에 1년권(365일)을 1,200,000원에 결제하고 2026-12-10에 해지를 통보한 회원입니다.\n\n공정거래위원회 「소비자분쟁해결기준」(고시 제2025-14호, 시행 2025-12-18) 체육시설업 기준은 소비자 사유로 이용개시일 이후 해지할 때 반환금액을 "[이용료-(이용료×이미 경과한 기간(일수)/계약상 이용 기간(일수))] - 위약금"으로 정하고, 이용료는 "계약 시 납부한 총 금액", 위약금은 "이용료의 1/10"으로 적고 있습니다.\n\n이 기준을 적용하면 1,200,000 − 1,200,000 × 61/365 − 120,000 = 879,452원입니다. 제시하신 560,000원과 319,452원 차이가 있어, 산정 근거를 알려 주시고 위 기준에 따른 환급을 검토해 주시기를 요청드립니다.\n\n(권고 기준 적용 결과이며, 개별 약정과 사실관계에 따라 달라질 수 있습니다.)',
      discarded: { quotes: 1, numbers: 0, notes: ['줄 번호가 원문과 맞지 않은 인용 1건을 제외했습니다.'] },
    };
  }

  function mockWedding(situation) {
    const cur = srcRow(WED_CUR, 12), prev = srcRow(WED_PREV, 10);
    const mk = (pct, relPath, line, amount) => ({ frame: '남은 날 구간표',
      formulaText: `8,000,000 − 8,000,000 × ${pct}%`,
      inputs: [
        { name: '총비용(납부액)', value: 8000000, source: { type: 'user' } },
        { name: '예식일까지 남은 날', value: 20, source: { type: 'derived', from: '통보일 2026-12-10 ~ 예식일 2026-12-30' } },
        { name: '위약금 비율', value: `${pct}%`, source: { type: 'line', relPath, line } },
      ],
      amount, amountAlt: null, altNote: null, vendorOffer: null, difference: null, withheld: false, withheldReason: null });
    const side = (relPath, from, to, mine, next) => {
      const f = readData(relPath);
      const rows = [];
      for (let n = from; n <= to; n++) rows.push({ line: n, text: f.lines[n - 1], isMine: n === mine, isNextBoundary: n === next });
      return { relPath, noticeNo: f.noticeNo, effectiveDate: f.effectiveDate, rows };
    };
    return { ...base(situation),
      structured: { industryCandidates: ['예식업'], paymentMethod: '미상', amountPaid: 8000000, vendorOffer: null,
        contractDate: '2025-11-20', startDate: null, cancelDate: '2026-12-10', eventDate: '2026-12-30',
        contractDays: null, elapsedDays: null, daysUntilEvent: 20, usage: '미상', vendorClaim: '미상', counterpartyType: '사업자',
        missing: ['결제 방식', '업체 제시액'],
        queries: { casual: '예식장 취소 위약금', formal: '예식업 소비자의 귀책사유로 인한 계약해제 예식일 29일전 이후 총비용 배상' } },
      status: '적용 가능', statusReason: '예식업 표의 소비자 사유 해제 구간 행이 상황과 대응합니다. 다만 두 판의 해당 행이 다릅니다.',
      editionNotice: { revisionDate: REVISION, contractBeforeRevision: true, straddle: true, rowsDiffer: true, needsCheck: true, label: '적용 판 확인 필요' },
      rows: [
        { ...cur, badge: '권고 고시', verdict: '조건부', role: 'basis', reason: '현행판: 예식일 29~10일 전 통보 구간' },
        { ...prev, badge: '권고 고시', verdict: '조건부', role: 'basis', reason: '직전판: 예식일 29일 전~당일 통보 구간' },
        srcRow(WED_CUR, 26, { badge: '권고 고시', verdict: '해당', role: 'definition', reason: '총비용의 정의' }),
      ],
      settlement: null,
      editionSettlements: [
        { edition: 'current', noticeNo: cur.noticeNo, effectiveDate: cur.effectiveDate, row: { relPath: WED_CUR, line: 12, text: cur.text }, settlement: mk(40, WED_CUR, 12, 4800000) },
        { edition: 'previous', noticeNo: prev.noticeNo, effectiveDate: prev.effectiveDate, row: { relPath: WED_PREV, line: 10, text: prev.text }, settlement: mk(35, WED_PREV, 10, 5200000) },
      ],
      sideBySide: { current: side(WED_CUR, 9, 14, 12, 13), previous: side(WED_PREV, 7, 10, 10, null),
        nextBoundary: { date: '2026-12-21', daysFromNow: 11, text: '2026-12-21(예식 9일 전)부터 현행판에서는 다음 행(9~1일 전 통보)이 대응합니다.' } },
      lawChecks: lawItems({ '할부거래법': { result: '정보 부족', reason: '결제 방식이 상황문에 없습니다.', toConfirm: '할부 결제 여부와 기간' } }),
      message: '안녕하세요. 2025-11-20에 계약하고 총비용 8,000,000원을 납부한 뒤, 2026-12-10에 예식(2026-12-30) 취소를 통보한 계약자입니다.\n\n공정거래위원회 「소비자분쟁해결기준」 예식업 기준은 계약 이후 개정되었습니다. 현행판(고시 제2025-14호, 시행 2025-12-18)의 해당 행은 "총비용의 40% 배상", 직전판(고시 제2024-32호, 시행 2024-12-27)의 해당 행은 "총비용의 35% 배상"입니다.\n\n귀사가 어느 판의 기준과 어떤 산식을 적용하는지 알려 주시기 바랍니다.\n\n(권고 기준 적용 결과이며, 개별 약정과 사실관계에 따라 달라질 수 있습니다.)',
    };
  }

  function mockCourse(situation) {
    return { ...base(situation),
      structured: { industryCandidates: ['인터넷콘텐츠업(온라인 강의)'], paymentMethod: '온라인', amountPaid: 330000, vendorOffer: 0,
        contractDate: '2026-12-05', startDate: null, cancelDate: '2026-12-10', eventDate: null,
        contractDays: null, elapsedDays: 5, daysUntilEvent: null, usage: '미상', vendorClaim: '결제 후에는 환불 불가', counterpartyType: '사업자',
        missing: ['수강(제공) 개시 여부', '수강한 분량'],
        queries: { casual: '온라인 강의 환불', formal: '통신판매 청약철회 기간 디지털콘텐츠 제공 개시' } },
      status: '정보·근거 부족', statusReason: '강의 제공이 시작됐는지에 따라 대응하는 조문이 달라집니다. 그 값이 상황문에 없어 금액을 내지 않습니다.',
      rows: [
        srcRow(L_EC, 5, { badge: '법령', verdict: '조건부', role: 'law', reason: '온라인 결제 후 5일 경과. 청약철회 기간 조문' }),
        srcRow(L_EC, 6, { badge: '법령', verdict: '조건부', role: 'law', reason: '청약철회를 할 수 없는 경우(제공 개시 등)' }),
      ],
      settlement: { frame: '청약철회 전액 환급', formulaText: null, inputs: [{ name: '결제액', value: 330000, source: { type: 'user' } }],
        amount: null, amountAlt: null, altNote: null, vendorOffer: 0, difference: null, withheld: true,
        withheldReason: '제공 개시 여부가 확인되지 않아 하나의 금액을 내지 않습니다.' },
      scenarios: [
        { label: '제공이 시작되지 않았다면', condition: '강의를 한 번도 열지 않았고 제공 개시 조치가 없었던 경우',
          settlement: { frame: '청약철회 전액 환급', formulaText: '330,000', inputs: [{ name: '결제액', value: 330000, source: { type: 'user' } }],
            amount: 330000, amountAlt: null, altNote: null, vendorOffer: 0, difference: 330000, withheld: false, withheldReason: null } },
        { label: '제공이 시작됐다면', condition: '강의 일부를 수강했거나 제공이 개시된 경우',
          settlement: { frame: '청약철회 전액 환급', formulaText: null, inputs: [], amount: null, amountAlt: null, altNote: null, vendorOffer: 0, difference: null,
            withheld: true, withheldReason: '수강한 분량과 계약 기간이 있어야 계산할 수 있습니다.' } },
      ],
      lawChecks: lawItems({
        '전자상거래법 청약철회': { result: '정보 부족', reason: '온라인 결제 후 5일이 지났습니다. 제공 개시 여부가 상황문에 없습니다.', rows: [lawRow(L_EC, 5), lawRow(L_EC, 6)], toConfirm: '강의 제공이 시작됐는지, 업체가 청약철회 제한 사실을 표시했는지' },
        '방문판매법 계속거래': { result: '적용 조건 충족', reason: '6개월 수강권으로 1개월 이상 계속 공급되는 계약입니다.', rows: [lawRow(L_DOOR, 10)], toConfirm: null },
        '계속거래 고시': { result: '정보 부족', reason: '컴퓨터 통신교육업에 해당하는지 확인이 필요합니다.', rows: [lawRow(G_CONT, 6), lawRow(G_CONT, 7)], toConfirm: '서비스 이용가능일' },
        '학원법': { result: '해당 없음', reason: '학원·교습소 등록 시설이라는 내용이 없습니다.' },
      }),
      message: '안녕하세요. 2026-12-05에 온라인 강의 6개월 수강권을 330,000원에 결제하고 2026-12-10에 환불을 요청한 수강생입니다.\n\n「전자상거래 등에서의 소비자보호에 관한 법률」 제17조는 청약철회 기간과 청약철회를 할 수 없는 경우를 정하고 있습니다. "결제 후 환불 불가"가 이 조문의 어느 사유에 해당하는지, 제공 개시 시점을 어떻게 보시는지 알려 주시기 바랍니다.\n\n(권고 기준 적용 결과이며, 개별 약정과 사실관계에 따라 달라질 수 있습니다.)',
    };
  }

  function mockPrivate(situation) {
    return { ...base(situation),
      structured: { industryCandidates: ['중고 물품 개인 간 거래'], paymentMethod: '현장', amountPaid: 450000, vendorOffer: 0,
        contractDate: null, startDate: null, cancelDate: null, eventDate: null, contractDays: null, elapsedDays: null, daysUntilEvent: null,
        usage: '미상', vendorClaim: '환불 거절', counterpartyType: '개인', missing: ['거래일'],
        queries: { casual: '중고거래 환불', formal: '소비자분쟁해결기준 적용 대상 사업자와 소비자' } },
      status: '적용 대상 아님', statusReason: '상대방이 사업자가 아닌 개인입니다. 소비자분쟁해결기준은 사업자와 소비자 사이의 분쟁에 쓰는 기준이라 금액을 내지 않습니다.',
      lawChecks: lawItems({}),
      checklist: [],
    };
  }

  const pickMock = (s) => (/예식|웨딩|결혼식/.test(s) ? mockWedding : /강의|수강|인강/.test(s) ? mockCourse : /중고|직거래|개인 판매/.test(s) ? mockPrivate : mockGym);

  const STEP_LABEL = { mydata: '내 자료 탐색', structure: '상황 구조화', retrieve: '기준 행 검색', edition: '적용 판 확인', lawcheck: '법령 점검', judge: '행 판별·숫자 추출', verify: '원문 대조', settle: '정산', message: '메시지 작성', report: '결과 저장' };
  // [step, ms, mock calls made in that step]
  const MOCK_PLAN = [
    ['structure', 2100, [['qwen', '상황 구조화', { prompt_tokens: 812, completion_tokens: 264, total_tokens: 1076 }]]],
    ['retrieve', 900, [['autorag-lite', '기준 행 검색(생활어 질의)', null], ['autorag-lite', '기준 행 검색(법령어 질의)', null]]],
    ['edition', 120, []],
    ['lawcheck', 800, [['autorag-lite', '법령 조문 재검색', null]]],
    ['judge', 2600, [['qwen', '행 판별·숫자 추출', { prompt_tokens: 5230, completion_tokens: 611, total_tokens: 5841 }]]],
    ['verify', 150, []],
    ['settle', 100, []],
    ['message', 1700, [['qwen', '업체에 보낼 메시지 작성', { prompt_tokens: 1490, completion_tokens: 402, total_tokens: 1892 }]]],
    ['report', 300, [['autorag-report', '결과 저장(recordReport)', null]]],
  ];
  const mockCalls = [];
  let mockSeq = 0;
  const mockListeners = new Set();
  function mockLog(kind, purpose, ms, usage) {
    const rec = { seq: ++mockSeq, at: new Date().toISOString(), kind, model: kind === 'qwen' || kind === 'autorag-agent' ? (process.env.QWEN_MODEL || 'qwen4-max') : null,
      purpose, ms: Math.round(ms), ok: true, usage: usage || null, error: null, meta: { mock: true } };
    mockCalls.push(rec);
    for (const fn of mockListeners) fn(rec);
    return rec;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const SPEED = Number(process.env.MOCK_SPEED || 1);

  async function runMock(situation, { onStep, onPartial }) {
    const t0 = Date.now();
    const from = mockSeq + 1;
    const result = pickMock(situation)(situation);
    for (const [step, ms, calls] of MOCK_PLAN) {
      onStep({ step, label: STEP_LABEL[step], state: 'start', ms: 0, summary: null });
      const each = (ms * SPEED) / Math.max(1, calls.length);
      if (!calls.length) await sleep(ms * SPEED);
      for (const [kind, purpose, usage] of calls) { await sleep(each); mockLog(kind, purpose, each, usage); }
      onStep({ step, label: STEP_LABEL[step], state: 'done', ms: Math.round(ms * SPEED), summary: null });
      if (step === 'settle' && onPartial) onPartial({ ...result, lawChecks: [], message: null, ms: Date.now() - t0, partial: true });
    }
    result.ms = Date.now() - t0;
    result.callSeqRange = [from, mockSeq];
    return result;
  }
  async function mockAgent(result, question) {
    await sleep(6000 * SPEED);
    mockLog('autorag-agent', question ? '후속 질문' : '함께 확인할 조항 찾기', 6000 * SPEED, { prompt_tokens: 18200, completion_tokens: 940, total_tokens: 19140 });
    const isWed = result.rows.some((r) => r.relPath === WED_CUR);
    const picks = isWed ? [[WED_CUR, 15, '계약체결일로부터 15일 이내 청약철회 행'], [WED_CUR, 26, '총비용의 정의'], [WED_PREV, 11, '직전판의 청약철회 행']]
      : [[GYM, 12, '사은품 반환에 관한 주'], [GYM, 17, '참고: 위약금 기준 표기'], [G_CONT, 8, '계속거래 고시 별표의 같은 업종 행']];
    const cards = picks.map(([relPath, line, note]) => { const r = srcRow(relPath, line); return { relPath, line, quote: r.text.slice(0, 220), noticeNo: r.noticeNo, effectiveDate: r.effectiveDate, edition: r.edition, note }; });
    return { answer: question ? `질문 "${question}"과 관련해 원문에서 찾은 줄입니다. 아래 인용을 직접 확인해 주세요.` : '같은 업종 표의 주·비고와 관련 고시에서 함께 확인할 줄을 찾았습니다.', cards, failedCount: 1, ms: 6000 * SPEED };
  }

  // ---------- http helpers ----------
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8' };
  const sendJSON = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 200000) { reject(new Error('요청이 너무 큽니다.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('요청 본문을 읽지 못했습니다.')); } });
      req.on('error', reject);
    });
  }
  function openSSE(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    let open = true;
    const beat = setInterval(() => { if (open) res.write(': keep-alive\n\n'); }, 10000);
    const cleanups = [];
    res.on('close', () => { open = false; clearInterval(beat); cleanups.forEach((f) => { try { f(); } catch {} }); });
    return {
      send(event, data) { if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
      onClose(f) { cleanups.push(f); },
      end() { if (open) { open = false; clearInterval(beat); cleanups.forEach((f) => { try { f(); } catch {} }); res.end(); } },
    };
  }
  const plain = (e) => {
    let s = String((e && e.message) || e || '알 수 없는 오류');
    for (const name of ['DASHSCOPE_API_KEY', 'GEMINI_API_KEY']) { const k = process.env[name]; if (k && k.length >= 6) s = s.split(k).join('<redacted>'); }
    return s.replace(/Bearer\s+[A-Za-z0-9._\-]+/g, 'Bearer <redacted>').slice(0, 400);
  };
  async function subscribeCalls(sse, mode) {
    if (mode === 'mock') { const fn = (c) => sse.send('call', c); mockListeners.add(fn); sse.onClose(() => mockListeners.delete(fn)); return; }
    const cl = await loadCalllog();
    if (cl && typeof cl.onCall === 'function') { const off = cl.onCall((c) => sse.send('call', c)); sse.onClose(() => { if (typeof off === 'function') off(); }); }
  }
  function appliedEditionOf(r) {
    const n = r.editionNotice || {};
    if (n.needsCheck) return 'both';
    if (n.contractBeforeRevision === true && n.straddle === false) return 'previous';
    return 'current';
  }

  // ---------- routes ----------
  async function handleCase(req, res) {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: plain(e) }); }
    const situation = String(body.situation || '').trim();
    if (!situation) return sendJSON(res, 400, { error: '상황을 한 줄 이상 적어 주세요.' });
    const mode = await currentMode();
    const sse = openSSE(req, res);
    sse.send('mode', { mode });
    await subscribeCalls(sse, mode);
    const useMyData = body.useMyData === true && mode !== 'mock';
    const onStep = (s) => sse.send('step', { ...s, label: STEP_LABEL[s.step] || s.label || s.step });
    // Agent progress text is cumulative: forward only the latest text, at most ~4 times a second.
    // It goes to the browser only; it is never written to the server log.
    let myText = null, myTimer = null, myLast = 0, myDone = false;
    const t0My = Date.now();
    const flushMy = () => { myTimer = null; if (myDone || myText == null) return; myLast = Date.now(); sse.send('mydata', { text: myText.slice(-600), elapsedMs: Date.now() - t0My }); };
    const onMyDataProgress = (p) => {
      const t = p && typeof p.text === 'string' ? p.text : '';
      if (!t.trim()) return;
      myText = t;
      if (myTimer) return;
      myTimer = setTimeout(flushMy, Math.max(0, 250 - (Date.now() - myLast)));
    };
    // while the exploration runs (70-135 s) an event every 5 s keeps the page's idle timer honest
    const myBeat = useMyData ? setInterval(() => { if (!myDone) sse.send('mydata', { elapsedMs: Date.now() - t0My }); }, 5000) : null;
    const stopMy = () => { myDone = true; clearTimeout(myTimer); clearInterval(myBeat); };
    sse.onClose(stopMy);
    const onStepMy = (s) => { if (s.step === 'mydata' && s.state !== 'start') stopMy(); onStep(s); };
    try {
      let result;
      const onPartial = (r) => sse.send('partial', r);
      if (mode === 'mock') result = await runMock(situation, { onStep, onPartial });
      else {
        const p = await loadPipeline();
        if (!p) throw new Error('분석 모듈(src/pipeline.js)을 불러오지 못했습니다: ' + plain(pipelineErr));
        result = await p.runCase(situation, { onStep: onStepMy, onPartial, useMyData, onMyDataProgress });
      }
      remember(result);
      if (mode === 'mock') mockIds.add(result.id);
      sse.send('result', result);
    } catch (e) {
      console.error('[case]', plain(e));
      sse.send('error', { message: '분석을 끝내지 못했습니다. ' + plain(e) });
    }
    stopMy();
    sse.end();
  }

  async function handleAgent(req, res, kind) {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: plain(e) }); }
    const result = results.get(String(body.caseId || ''));
    if (!result) return sendJSON(res, 404, { error: '이 사건의 결과가 서버에 없습니다. 먼저 상황을 다시 실행해 주세요.' });
    const question = String(body.question || '').trim();
    if (kind === 'ask' && !question) return sendJSON(res, 400, { error: '질문을 적어 주세요.' });
    const mode = mockIds.has(result.id) ? 'mock' : 'real';
    const sse = openSSE(req, res);
    sse.send('mode', { mode });
    await subscribeCalls(sse, mode);
    try {
      let out;
      if (mode === 'mock') out = await mockAgent(result, kind === 'ask' ? question : null);
      else {
        const m = await importSrc('agentcheck.js');
        const appliedEdition = appliedEditionOf(result);
        out = kind === 'ask' ? await m.agentAsk({ question, appliedEdition, situation: result.situation, rows: result.rows || [] })
          : await m.agentCrossCheck({ situation: result.situation, appliedEdition, rows: result.rows || [] });
      }
      sse.send('result', out);
    } catch (e) {
      console.error('[agent]', plain(e));
      sse.send('error', { message: 'AutoRAG Agent 호출을 끝내지 못했습니다. ' + plain(e) });
    }
    sse.end();
  }

  async function handleCalls(url, res) {
    const since = Number(url.searchParams.get('since') || 0) || 0;
    const mode = await currentMode();
    if (mode === 'mock') return sendJSON(res, 200, { mode, calls: mockCalls.filter((c) => c.seq > since) });
    const cl = await loadCalllog();
    sendJSON(res, 200, { mode, calls: cl ? cl.getCalls({ sinceSeq: since }) : [] });
  }

  function serveStatic(url, res) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('찾을 수 없습니다.'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  }

  // Optional shared access code (ACCESS_CODE) for when the server is reachable from outside this machine.
  // Without the env var nothing changes. The code is compared in constant time and kept in an HttpOnly cookie.
  const ACCESS_CODE = process.env.ACCESS_CODE || '';
  const sameCode = (v) => {
    const a = Buffer.from(String(v || '')); const b = Buffer.from(ACCESS_CODE);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const accessAllowed = (req, res, url) => {
    if (!ACCESS_CODE) return true;
    const cookie = /(?:^|;s*)r3_access=([^;]+)/.exec(req.headers.cookie || '');
    if (cookie && sameCode(decodeURIComponent(cookie[1]))) return true;
    const given = url.searchParams.get('code');
    if (given && sameCode(given)) {
      res.writeHead(302, { 'Set-Cookie': `r3_access=${encodeURIComponent(ACCESS_CODE)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`, Location: url.pathname });
      res.end();
      return false;
    }
    if (url.pathname.startsWith('/api/')) { sendJSON(res, 401, { error: '접속 코드가 필요합니다' }); return false; }
    res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3R</title><body style="font-family:system-ui,sans-serif;max-width:360px;margin:18vh auto;padding:0 16px"><h1 style="font-size:20px">3R 팀 테스트</h1><p style="color:#555;font-size:14px">전달받은 접속 코드를 입력하세요.</p><form method="get" action="/"><input name="code" type="password" autofocus autocomplete="off" style="width:100%;padding:10px;font-size:16px;box-sizing:border-box;border:1px solid #ccc;border-radius:8px"><button style="margin-top:10px;padding:10px 16px;font-size:15px;border:0;border-radius:999px;background:#111;color:#fff">들어가기</button></form></body>');
    return false;
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname;
      if (!accessAllowed(req, res, url)) return;
      if (req.method === 'POST' && p === '/api/case') return await handleCase(req, res);
      if (req.method === 'POST' && p === '/api/agent/check') return await handleAgent(req, res, 'check');
      if (req.method === 'POST' && p === '/api/agent/ask') return await handleAgent(req, res, 'ask');
      if (req.method === 'GET' && p === '/api/calls') return await handleCalls(url, res);
      if (req.method === 'GET' && p === '/api/examples') return sendJSON(res, 200, { examples: loadExamples() });
      if (req.method === 'GET' && p === '/api/mydata') return await handleMyData(res);
      if (req.method === 'GET' && p === '/api/health') {
        const mode = await currentMode();
        return sendJSON(res, 200, { ok: true, mode, model: process.env.QWEN_MODEL || 'qwen4-max', pipelineError: mode === 'real' || !pipelineErr ? null : plain(pipelineErr) });
      }
      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(url, res);
      res.writeHead(405); res.end();
    } catch (e) {
      console.error('[http]', plain(e));
      if (!res.headersSent) sendJSON(res, 500, { error: '서버 오류가 났습니다. ' + plain(e) });
      else res.end();
    }
  });

  // Refuse to start when the port is taken; never touch the other listener.
  const taken = await new Promise((resolve) => {
    const s = net.connect({ port: PORT, host: HOST });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(800, () => { s.destroy(); resolve(false); });
  });
  if (taken) {
    console.error(`포트 ${PORT}을 다른 프로세스가 쓰고 있습니다. PORT 환경 변수로 다른 포트를 지정해 주세요.`);
    process.exit(1);
  }
  server.on('error', (e) => { console.error('서버를 시작하지 못했습니다: ' + plain(e)); process.exit(1); });
  server.listen(PORT, HOST, async () => {
    console.log(`3R  http://${HOST}:${PORT}  (mode: ${await currentMode()})`);
    prepareMyData(); // non-blocking: /api/mydata reports 준비 중 / 완료
  });
})();
