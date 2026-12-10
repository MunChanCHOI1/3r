// 3R demo page: same /api/case stream as the main screen, laid out as scenes for a recorded walkthrough.
// Keys: ← → (or Space) move scenes, R back to the question, H hides the key hint (recording).
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const won = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString('ko-KR'));
  const num = (v) => (typeof v === 'number' ? v.toLocaleString('ko-KR') : String(v ?? ''));
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }

  // ---------------------------------------------------------------- stage scaling (1920x1080)
  const stage = $('stage');
  function fit() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }
  addEventListener('resize', fit); fit();

  // ---------------------------------------------------------------- scenes
  const scenes = [...document.querySelectorAll('.scene')];
  const names = scenes.map((s) => s.dataset.scene);
  const available = new Set(['ask']);
  let cur = 0;
  const dots = $('dots');
  scenes.forEach((s, i) => dots.append(h('li', { onclick: () => go(i), text: `${i + 1} ${s.dataset.title}` })));
  function paintDots() {
    [...dots.children].forEach((d, i) => { d.classList.toggle('on', i === cur); d.classList.toggle('off', !available.has(names[i])); });
    paintNext();
  }
  // a "next" button at the bottom of scenes 2-6; on scene 2 it appears only once the whole run has finished
  let runDone = false;
  const nextIndex = (i) => { for (let j = i + 1; j < scenes.length; j++) if (available.has(names[j])) return j; return -1; };
  scenes.forEach((s, i) => {
    if (i === 0) return;
    const btn = h('button', { type: 'button', class: 'next-btn' });
    btn.addEventListener('click', () => { const j = nextIndex(i); if (j >= 0) go(j); else { go(0); $('situation').focus(); } });
    s.append(h('div', { class: 'next-row' }, btn));
  });
  function paintNext() {
    scenes.forEach((s, i) => {
      const btn = s.querySelector('.next-btn'); if (!btn) return;
      const j = nextIndex(i);
      btn.hidden = names[i] === 'run' ? !runDone : false;
      btn.classList.toggle('home', j < 0);
      btn.textContent = j >= 0 ? `다음: ${scenes[j].dataset.title}  →` : '새 질문하기  ↺';
    });
  }
  function go(i) {
    if (i < 0 || i >= scenes.length || !available.has(names[i])) return;
    cur = i;
    scenes.forEach((s, j) => s.classList.toggle('on', j === i));
    paintDots();
    buddyForScene(names[i]);
  }

  // ---------------------------------------------------------------- buddy (detective character)
  const POSES = ['idle', 'wave', 'think', 'question', 'receipt', 'search', 'compare', 'calc', 'write', 'read', 'check', 'wink'];
  for (const p of POSES) { const im = new Image(); im.src = `char/${p}.png`; } // preload: no blank frame on a swap
  const STEP_BUDDY = {
    mydata: ['receipt', '내 자료 폴더를 직접 열어 보는 중', 'AutoRAG Agent'],
    structure: ['think', '상황을 정리하는 중', 'Qwen API'],
    retrieve: ['search', '고시 원문에서 내 경우의 줄을 찾는 중', 'AutoRAG 검색'],
    edition: ['compare', '현행판과 직전판을 비교하는 중', '코드'],
    lawcheck: ['read', '법령 6개 항목을 점검하는 중', '코드 + 검색'],
    judge: ['idle', '어느 줄이 내 경우인지 판별하는 중', 'Qwen API'],
    verify: ['check', '인용과 숫자를 원문과 대조하는 중', '코드'],
    settle: ['calc', '코드로 계산하는 중', '코드'],
    message: ['write', '업체에 보낼 메시지를 쓰는 중', 'Qwen API'],
    report: ['check', '결과를 저장하는 중', 'AutoRAG'],
  };
  let buddyPose = 'wave', lastResult = null, running = false;
  function buddy(pose, text, { tag = null, busy = false } = {}) {
    const img = $('buddyImg'), bub = document.querySelector('.buddy-bubble');
    if (pose !== buddyPose) {
      buddyPose = pose; img.src = `char/${pose}.png`;
      img.classList.remove('swap'); void img.offsetWidth; img.classList.add('swap');
    }
    const t = $('buddyText');
    if (t.textContent !== text || t.classList.contains('dots3') !== busy) {
      t.textContent = text; t.classList.toggle('dots3', busy);
      bub.classList.remove('swap'); void bub.offsetWidth; bub.classList.add('swap');
    }
    const tg = $('buddyTag'); tg.hidden = !tag; if (tag) { tg.textContent = tag; tg.className = 'chip ' + (/Agent/.test(tag) ? 'chip-violet' : /Qwen/.test(tag) ? 'chip-accent' : /검색|AutoRAG/.test(tag) ? 'chip-teal' : ''); }
    document.querySelector('.buddy').classList.toggle('busy', busy);
  }
  function buddyDone(r) {
    const st = r && r.settlement;
    if (r && r.status === '적용 대상 아님') return buddy('question', '이 건은 소비자분쟁해결기준의 대상이 아니에요.');
    if (r && r.editionNotice && r.editionNotice.needsCheck) return buddy('compare', '개정 전후에 걸친 계약이에요. 두 판을 나란히 보여 드릴게요.');
    if (!st || st.withheld || st.amount == null) return buddy('question', '출처를 확인 못 한 숫자가 있어서 금액은 내지 않았어요.');
    const d = st.difference;
    return buddy('wink', `기준대로면 ${won(st.amount)}원!` + (d > 0 ? ` 업체 제시액보다 ${won(d)}원 많아요.` : ''));
  }
  function buddyForScene(n) {
    if (running) return; // during a run the steps drive the character
    if (n === 'ask') return buddy('wave', '질문을 넣어 주세요. 기준부터 찾아볼게요.');
    if (!lastResult) return;
    const r = lastResult, st = r.settlement || {};
    if (n === 'run') return buddyDone(r);
    if (n === 'evidence') return buddy('receipt', r.evidence ? '내 자료에서 찾은 줄이에요. 줄 번호까지 대조했어요.' : '지금은 mock 모드라 내 자료는 열지 않았어요.', { tag: 'AutoRAG Agent' });
    if (n === 'rows') return buddy('search', '어려운 말은 쉽게 풀었어요. 원문은 버튼을 누르면 보여요.', { tag: 'AutoRAG 검색' });
    if (n === 'calc' && ((r.editionSettlements || []).length || (r.scenarios || []).length)) return buddy('compare', (r.editionSettlements || []).length ? '기준이 바뀌기 전과 후에 금액이 달라서 둘 다 보여 드려요.' : '조건에 따라 금액이 달라져요. 내 경우를 확인해 보세요.', { tag: '코드' });
    if (n === 'calc') return st.amount != null && !st.withheld ? buddy('calc', '계산은 AI가 아니라 코드가 했어요. 숫자마다 어디서 왔는지 적혀 있어요.', { tag: '코드' }) : buddy('question', '출처 없는 숫자가 있어서 계산을 멈췄어요.');
    if (n === 'message') return buddy('write', '복사해서 그대로 보내면 돼요. 거절하면 1372에 상담해 보세요.', { tag: 'Qwen API' });
  }
  const goName = (n) => go(names.indexOf(n));
  function step(dir) {
    for (let i = cur + dir; i >= 0 && i < scenes.length; i += dir) if (available.has(names[i])) return go(i);
  }
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'TEXTAREA') {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(); }
      return;
    }
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'r' || e.key === 'R') { goName('ask'); $('situation').focus(); }
    else if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('rec');
    else if (/^[1-6]$/.test(e.key)) go(Number(e.key) - 1);
  });

  // ---------------------------------------------------------------- examples, health
  const FALLBACK = [{ label: '헬스장 환급', situation: '헬스장 1년권을 중간에 그만두려는데 업체가 56만 원만 돌려준대요. 기준대로면 얼마예요?', useMyData: true }];
  let mode = null;
  const PRESETS = [
    { label: '헬스장 61일', expect: '879,452원 (차이 319,452원)', situation: '헬스장 1년권을 2026년 3월 1일에 120만 원에 현장 결제했고(이용 기간 2026-03-01~2027-02-28, 365일) 61일 이용 후 2026년 5월 1일에 해지를 통보했습니다. 업체는 할인가 계약이라 정가로 빼고 위약금 20%를 떼면 56만 원이라고 합니다.' },
    { label: '예식 판 걸침', expect: '적용 판 확인 필요: 현행 6,000,000원 / 직전 5,250,000원', situation: '2025년 10월 20일에 웨딩홀과 예식 계약을 했습니다. 예식일은 2026년 3월 21일이고 총비용은 1,500만 원, 계약금 150만 원을 냈습니다. 개인 사정으로 2026년 3월 1일(예식 20일 전)에 취소를 통보했더니 웨딩홀은 총비용의 40%인 600만 원을 위약금으로 내라고 합니다. 계약할 때 받은 안내문에는 35%라고 적혀 있었습니다.' },
    { label: '예식 개정 후', expect: '기준 위약금 6,000,000원 (40%)', situation: '2026년 1월 10일에 웨딩홀과 예식 계약을 했습니다. 예식일은 2026년 5월 23일이고 총비용은 1,500만 원, 계약금 150만 원을 냈습니다. 개인 사정으로 2026년 5월 3일(예식 20일 전)에 취소를 통보했습니다. 웨딩홀은 위약금이 총비용의 35%인 525만 원이라고 합니다.' },
    { label: '웨딩홀 일방 취소', expect: '기준 받을 금액 14,590,000원', situation: '웨딩홀 쪽에서 취소한 건으로 문의드립니다. 2026년 2월 20일에 웨딩홀을 계약했고 결혼식 날은 2026년 5월 23일 토요일이었습니다. 견적 총액은 18,700,000원이었고 계약금 1,500,000원은 온라인 계좌이체로 냈습니다. 그런데 2026년 5월 2일에 웨딩홀이 내부 사정으로 그날 홀을 쓸 수 없다면서 일방적으로 취소를 통보했어요. 웨딩홀은 계약금 두 배인 3,000,000원을 주겠다고 합니다. 제가 웨딩홀한테서 받을 수 있는 돈이 모두 얼마인지 알고 싶습니다.' },
    { label: '독서실 9일', expect: '기준 환급액 42,000원', situation: "동네 독서실 1개월 이용권 150,000원 현장에서 카드 일시불로 끊고 2026년 11월 2일부터 다녔어요. 입구에 '1일권 12,000원'이라고 붙어 있고요. 9일 쓰고 10일째 되는 날 그만둔다고 했더니 월권은 환불 안 된대요. 얼마 돌려받을 수 있어요?" },
    { label: '개인 중고거래', expect: '적용 대상 아님', situation: '중고거래 앱에서 개인 판매자에게 중고 노트북을 2026년 4월 2일에 70만 원 주고 직거래로 샀는데, 일주일 만에 화면이 고장 났습니다. 판매자는 개인 간 거래라 환불이 안 된다고 합니다. 환불받을 수 있는 기준이 있나요?' },
  ];
  async function init() {
    let ex = FALLBACK;
    try { ex = (await (await fetch('/api/examples')).json()).examples || FALLBACK; } catch { /* fallback */ }
    const box = $('examples');
    for (const e of ex) box.append(h('button', { type: 'button', text: e.label, onclick: () => { $('situation').value = e.situation; $('useMyData').checked = e.useMyData !== false; $('situation').focus(); } }));
    $('situation').value = ex[0].situation;
    $('useMyData').checked = ex[0].useMyData !== false;
    try {
      const j = await (await fetch('/api/health')).json();
      mode = j.mode; if (j.model) $('modelName').textContent = j.model;
      // team test cases (3r-team-dataset/test-cases): only in real mode, since mock has four fixed answers
      if (mode === 'real') for (const p of PRESETS) box.append(h('button', { type: 'button', class: 'preset', title: '기대: ' + p.expect, text: p.label, onclick: () => { $('situation').value = p.situation; $('useMyData').checked = false; $('situation').focus(); } }));
      const chip = $('modeChip');
      if (mode === 'mock') { chip.hidden = false; chip.className = 'chip chip-mock'; chip.textContent = 'mock 모드 · 고정 결과'; }
      else if (mode === 'real') { chip.hidden = false; chip.className = 'chip chip-ok'; chip.textContent = '실제 호출'; }
    } catch { /* stays hidden */ }
    go(0);
  }

  // ---------------------------------------------------------------- calls panel
  const KIND = {
    qwen: ['QWEN API', 'qwen'], 'autorag-lite': ['AUTORAG 검색', 'lite'], 'autorag-agent': ['AUTORAG AGENT', 'agent'],
    'autorag-report': ['AUTORAG 저장', 'report'],
  };
  const counts = {};
  function resetCalls() { $('calls').replaceChildren(); $('callsEmpty').hidden = false; for (const k in counts) delete counts[k]; paintCounts(); }
  function paintCounts() {
    const order = [['qwen', 'Qwen API'], ['autorag-agent', 'AutoRAG Agent'], ['autorag-lite', 'AutoRAG 검색']];
    $('callCounts').replaceChildren(...order.filter(([k]) => counts[k]).map(([k, l]) => h('span', {}, l, h('b', { text: counts[k] }))));
  }
  function addCall(c) {
    const [label, cls] = KIND[c.kind] || [String(c.kind || '호출').toUpperCase(), 'report'];
    counts[c.kind] = (counts[c.kind] || 0) + 1; paintCounts();
    $('callsEmpty').hidden = true;
    const u = c.usage && c.usage.total_tokens ? ` · ${num(c.usage.total_tokens)} tok` : '';
    const li = h('li', { class: `call ${cls}${c.ok === false ? ' fail' : ''}` },
      h('span', { class: 'k', text: label }), h('span', { class: 'p', text: c.purpose || '' }),
      h('span', { class: 't', text: c.ms != null ? `${(c.ms / 1000).toFixed(1)}s` : '' }),
      h('span', { class: 'm', text: `${c.model || ''}${u}${c.ok === false ? ' · 실패' : ''}` }));
    const list = $('calls');
    list.prepend(li);
    while (list.children.length > 12) list.lastChild.remove();
  }

  // ---------------------------------------------------------------- steps
  const STEPS = [
    ['mydata', '내 자료 탐색', 'AutoRAG Agent', 'chip-violet'], ['structure', '상황 구조화', 'Qwen', 'chip-accent'],
    ['retrieve', '기준 행 검색', 'AutoRAG 검색', 'chip-teal'], ['edition', '적용 판 확인', '코드', ''],
    ['lawcheck', '법령 6항목 점검', '코드 + 검색', ''], ['judge', '행 판별·숫자 추출', 'Qwen', 'chip-accent'],
    ['verify', '원문 대조', '코드', ''], ['settle', '정산', '코드', ''],
    ['message', '메시지 작성', 'Qwen', 'chip-accent'], ['report', '결과 저장', 'AutoRAG', 'chip-teal'],
  ];
  function resetSteps(useMy) {
    $('steps').replaceChildren(...STEPS.map(([k, l, who, cls]) => h('li', { id: 'st-' + k, class: k === 'mydata' && !useMy ? 'skip' : '' },
      h('span', { class: 'ic' }), h('span', {}, l), h('span', { class: 'chip who ' + cls, text: who }), h('span', { class: 'ms' }))));
  }
  function onStep(s) {
    const li = $('st-' + s.step); if (!li) return;
    li.classList.remove('skip', 'start', 'done');
    li.classList.add(s.state === 'start' ? 'start' : 'done');
    if (s.state !== 'start' && s.ms != null) li.querySelector('.ms').textContent = `${(s.ms / 1000).toFixed(1)}s`;
    if (s.step === 'mydata' && s.state !== 'start') $('agentLive').hidden = true;
    const b = STEP_BUDDY[s.step];
    if (b && s.state === 'start') buddy(b[0], b[1], { tag: b[2], busy: true });
  }

  // ---------------------------------------------------------------- run
  let busy = false;
  async function run() {
    if (busy) return;
    const situation = $('situation').value.trim(); if (!situation) return;
    const useMyData = $('useMyData').checked;
    busy = true; running = true; runDone = false; lastResult = null; $('runBtn').disabled = true;
    buddy('think', '좋아요, 찾아볼게요', { busy: true });
    for (const n of names) if (n !== 'ask') available.delete(n);
    available.add('run'); resetCalls(); resetSteps(useMyData && mode !== 'mock');
    $('agentLive').hidden = true; $('agentText').textContent = '';
    goName('run');
    let shownCalc = false;
    try {
      await readSSE('/api/case', { situation, useMyData }, {
        step: onStep,
        call: addCall,
        mydata: (d) => {
          $('agentLive').hidden = false;
          if (d.elapsedMs != null) $('agentSec').textContent = `${Math.round(d.elapsedMs / 1000)}초`;
          if (d.text) $('agentText').textContent = d.text.slice(-420);
        },
        partial: (r) => { render(r); shownCalc = true; },
        result: (r) => { lastResult = r; running = false; runDone = true; render(r); buddyDone(r); },
        error: (e) => { throw new Error(e && e.message ? e.message : '서버 오류'); },
      });
    } catch (e) {
      running = false; buddy('question', '앗, 진행이 멈췄어요: ' + String(e.message || e).slice(0, 60));
      $('steps').append(h('li', { class: 'start', style: 'grid-column:1/3;border-color:#b42318;color:#b42318' }, h('span'), String(e.message || e)));
    } finally {
      busy = false; running = false; $('runBtn').disabled = false; paintDots();
      void shownCalc;
    }
  }

  async function readSSE(url, body, handlers) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('text/event-stream')) {
      let msg = '서버가 요청을 처리하지 못했습니다.';
      try { const j = await res.json(); if (j.error) msg = j.error; } catch { /* keep */ }
      throw new Error(msg);
    }
    const rd = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = (block.match(/^event: (.*)$/m) || [])[1] || 'message';
        const data = block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
        if (!data) continue;
        let d; try { d = JSON.parse(data); } catch { continue; }
        if (handlers[ev]) handlers[ev](d);
      }
    }
  }

  // ---------------------------------------------------------------- render scenes
  const baseName = (p) => String(p || '').split('/').pop();
  function srcChip(src) {
    if (!src) return h('span', { class: 'chip chip-err', text: '출처 없음' });
    if (src.type === 'user') return h('span', { class: 'src src-user', text: '입력 문장' });
    if (src.type === 'derived') return h('span', { class: 'src src-der', text: '계산 · ' + (src.from || '') });
    if (src.type === 'evidence') return h('span', { class: 'src src-my', text: `내 자료 ${baseName(src.relPath || src.docName)}:${src.line}` });
    if (src.type === 'line') return h('span', { class: 'src', text: `${baseName(src.relPath)}:${src.line}` });
    return h('span', { class: 'chip', text: src.type || '?' });
  }
  function lineChip(relPath, line) { return h('span', { class: 'src', text: `${relPath}:${line}` }); }

  function render(r) {
    if (!r) return;
    // no auto-advance: the presenter moves on with → once the call log has been seen
    renderEvidence(r); renderRows(r); renderCalc(r); renderMessage(r);
    paintDots();
  }

  // replaceChildren() would print null/false as text: drop them first
  const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  // ---------------------------------------------------------------- scene 3: what the agent found in my files (file + summary only)
  const FACT_ORDER = ['amountPaid', 'totalCost', 'deposit', 'vendorOffer', 'vendorPenaltyClaim', 'contractDate', 'startDate', 'endDate', 'eventDate', 'cancelDate', 'contractDays', 'elapsedDays', 'totalCount', 'usedCount', 'paymentMethod', 'paymentChannel', 'industry', 'vendorClaim'];
  const FACT_LABEL = { amountPaid: '결제 금액', totalCost: '계약 총액', deposit: '계약금', vendorOffer: '업체가 주겠다는 금액', vendorPenaltyClaim: '업체가 청구한 위약금', contractDate: '계약일', startDate: '이용 시작일', endDate: '이용 종료일', eventDate: '예정일', cancelDate: '취소를 알린 날', contractDays: '계약 기간', elapsedDays: '이용한 기간', totalCount: '전체 횟수', usedCount: '이용한 횟수', paymentMethod: '결제 방식', paymentChannel: '결제 수단', industry: '업종', vendorClaim: '업체가 든 이유' };
  const MONEY_FIELDS = new Set(['amountPaid', 'totalCost', 'deposit', 'vendorOffer', 'vendorPenaltyClaim']);
  function docTitle(relPath, name) {
    const base = String(name || baseName(relPath)).replace(/\.(txt|md|csv|eml)$/i, '');
    let m = base.match(/^KakaoTalk_(\d{4})(\d{2})(\d{2})_(.+)$/i);
    if (m) return { title: `${m[4].replace(/_/g, ' ')} 카카오톡 대화`, date: `${m[1]}-${m[2]}-${m[3]}` };
    m = base.match(/^(\d{4}-\d{2}(?:-\d{2})?)_(.+)$/);
    if (m) return { title: m[2].replace(/_/g, ' '), date: m[1] };
    return { title: base.replace(/_/g, ' '), date: '' };
  }
  function factText(f) {
    const v = f.value;
    if (f.unit === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return shortDate(String(v));
    if (typeof v === 'number') return f.unit === '원' || MONEY_FIELDS.has(f.field) ? won(v) + '원' : num(v) + (f.unit || '');
    return String(v ?? '');
  }
  function renderEvidence(r) {
    const ev = r.evidence;
    const body = $('evidenceBody');
    if (!ev) {
      if (mode === 'mock') { put(body, h('p', { class: 'empty-note', text: 'mock 모드에서는 내 자료를 열지 않아요. 실제 모드에서는 AutoRAG Agent가 연결된 폴더를 직접 열어 보고, 찾은 파일과 내용이 여기에 나와요.' })); available.add('evidence'); }
      else available.delete('evidence');
      return;
    }
    available.add('evidence');
    const found = ev.found || [];
    const facts = (ev.facts || []).slice().sort((a, b) => (FACT_ORDER.indexOf(a.field) + 99) % 99 - (FACT_ORDER.indexOf(b.field) + 99) % 99);
    if (!found.length && !facts.length) { put(body, h('p', { class: 'empty-note', text: plain(ev.note) || '내 자료에서 관련 파일을 찾지 못해, 적어 주신 내용만 사용했어요.' })); return; }
    // files: one card each, title + a one-line summary of what was taken from it
    const files = new Map();
    for (const x of found) { if (!files.has(x.relPath)) files.set(x.relPath, { relPath: x.relPath, name: x.name, kind: x.kind, lines: 0, facts: [] }); files.get(x.relPath).lines += 1; }
    for (const f of facts) {
      const rp = f.source && (f.source.relPath || f.source.doc);
      if (!rp) continue;
      if (!files.has(rp)) files.set(rp, { relPath: rp, name: f.source.docName, kind: f.source.kind, lines: 0, facts: [] });
      files.get(rp).facts.push(f);
    }
    const list = [...files.values()].sort((a, b) => b.facts.length - a.facts.length || b.lines - a.lines);
    const shown = list.slice(0, 5);
    const fileCards = shown.map((d, k) => {
      const t = docTitle(d.relPath, d.name);
      const got = [...new Set(d.facts.map((f) => FACT_LABEL[f.field] || f.label || f.field))];
      return h('li', { class: 'ev-doc' + (got.length ? '' : ' quiet'), style: `transition-delay:${0.08 * k}s` },
        h('div', { class: 'ev-doc-top' }, h('span', { class: 'chip chip-violet', text: d.kind || '문서' }), h('span', { class: 'ev-doc-title', text: t.title })),
        h('p', { class: 'ev-doc-sum' }, got.length ? ['찾은 내용 · ', h('b', { text: got.join(', ') })] : '관련 내용만 확인했어요 (계산에는 쓰지 않음)'),
        t.date ? h('span', { class: 'ev-doc-date', text: shortDate(t.date) || t.date }) : null);
    });
    const more = list.length > shown.length ? h('li', { class: 'ev-more', text: `그 밖에 ${list.length - shown.length}개 파일도 확인했어요` }) : null;
    // facts: money as big tiles, the rest as a tidy list
    const tileOf = (f) => h('div', { class: 'ev-tile' }, h('p', { class: 'l', text: FACT_LABEL[f.field] || f.label || f.field }), h('p', { class: 'v', text: factText(f) }),
      f.source ? h('p', { class: 's', text: '출처 · ' + docTitle(f.source.relPath || f.source.doc, f.source.docName).title }) : null);
    const money = facts.filter((f) => MONEY_FIELDS.has(f.field)).slice(0, 4);
    const rest = facts.filter((f) => !MONEY_FIELDS.has(f.field)).slice(0, 6);
    const factBox = h('div', { class: 'ev-facts2' },
      money.length ? h('div', { class: 'ev-tiles' }, money.map(tileOf)) : null,
      rest.length ? h('dl', { class: 'ev-list' }, rest.map((f) => h('div', {}, h('dt', { text: FACT_LABEL[f.field] || f.label || f.field }), h('dd', { text: factText(f) }),
        f.source ? h('span', { class: 'ev-src', text: docTitle(f.source.relPath || f.source.doc, f.source.docName).title }) : null))) : null,
      !facts.length ? h('p', { class: 'empty-note', style: 'font-size:20px;padding:24px', text: '파일은 찾았지만 금액·날짜로 확인된 값은 없어요. 적어 주신 내용으로 계산했어요.' }) : null);
    const conf = ev.conflicts || [];
    const stat = `관련 파일 ${list.length}개` + (ev.ms ? ` · 탐색 ${Math.round(ev.ms / 1000)}초` : '') + ' · 값마다 파일의 그 줄과 대조했어요';
    put(body, 
      h('p', { class: 'ev-stat', text: stat }),
      h('div', { class: 'ev-grid2' }, h('ol', { class: 'ev-docs' }, fileCards, more), factBox),
      conf.length ? h('p', { class: 'ev-conf2' }, h('b', { text: '적어 주신 내용과 내 자료가 달라요 · ' }), conf.map((c) => FACT_LABEL[c.field] || c.label || c.field).join(', '), ' — 확인이 필요해요') : null);
  }

  // ---------------------------------------------------------------- plain-language helpers (scenes 4-6)
  const PLAIN_WORDS = [
    [/소비자의?\s*(책임\s*있는|귀책)\s*사유로?\s*인한/g, '내 사정으로 인한'], [/사업자의?\s*귀책\s*사유로?\s*인한/g, '업체 사정으로 인한'],
    [/소비자\s*사유/g, '내 사정'], [/사업자\s*사유/g, '업체 사정'], [/귀책\s*사유/g, '책임'], [/귀책/g, '책임'],
    [/계약\s*해제|계약\s*해지/g, '계약 취소'], [/해제|해지/g, '취소'], [/이용\s*개시일?\s*이후/g, '이용을 시작한 뒤'],
    [/이용\s*개시\s*전|이용\s*개시일?\s*이전/g, '이용을 시작하기 전'], [/개시/g, '시작'], [/사업자/g, '업체'], [/환급/g, '돌려받음'],
    [/경과/g, '지난'], [/통보/g, '알림'], [/행이 상황과 대응합니다/g, '줄이 내 상황과 맞습니다'], [/행이/g, '줄이'], [/조문/g, '법 조항'],
    [/상황문/g, '적어 주신 내용'], [/현행판/g, '최신 기준'], [/직전판/g, '바뀌기 전 기준'], [/(\d+)~(\d+)일 전 (알림 )?구간/g, '$1~$2일 전에 알린 경우'], [/두 판의 해당/g, '바뀌기 전과 후 기준의 해당'],
  ];
  const plain = (s) => PLAIN_WORDS.reduce((t, [re, to]) => t.replace(re, to), String(s ?? ''));
  const FRAME_PLAIN = {
    '이용 비례 공제': '쓴 기간만큼의 이용료와 위약금을 빼고, 나머지를 돌려받는 방식이에요.',
    '남은 날 구간표': '취소를 알린 날이 행사일까지 며칠 남았는지에 따라 위약금 비율이 정해지는 방식이에요.',
    '교습 경과 구간': '수업이 얼마나 진행됐는지에 따라 돌려받는 금액이 정해지는 방식이에요.',
    '청약철회 전액 환급': '정해진 기간 안에 취소하면 낸 돈을 모두 돌려받는 방식이에요.',
    '내용연수 감가': '쓴 기간만큼 물건 값을 깎고 남은 금액으로 계산하는 방식이에요.',
  };
  const framePlain = (f) => FRAME_PLAIN[f] || (/1일|일일/.test(f || '') ? '하루 요금에 쓴 날수를 곱한 금액을 빼고 돌려받는 방식이에요.' : '공식 기준에 적힌 비율과 금액으로 계산했어요.');
  const AMOUNT_PLAIN = { '기준 환급액': '기준 환급액 (공정위 고시 기준)', '기준 위약금': '기준대로 낼 위약금', '기준 받을 금액': '기준대로 받을 금액' };
  const amountPlain = (st) => AMOUNT_PLAIN[st && st.amountLabel] || (st && st.amountLabel) || '기준 환급액 (공정위 고시 기준)';
  function plainName(n) {
    const s = String(n || '');
    if (/이용료|결제액|납부한 총|낸 금액|납부액/.test(s) && !/총비용/.test(s)) return '처음에 낸 돈';
    if (/총비용/.test(s)) return '총비용';
    if (/계약금/.test(s)) return '계약금';
    if (/계약상 이용 기간|계약 일수|계약 기간/.test(s)) return '계약 기간';
    if (/경과|이용한|사용한|쓴/.test(s)) return '이미 쓴 기간';
    if (/남은 날/.test(s)) return '행사일까지 남은 날';
    if (/위약금 비율|공제 비율/.test(s)) return '위약금 비율';
    if (/배상 비율/.test(s)) return '배상 비율';
    if (/1일|하루/.test(s)) return '하루 요금';
    return s.replace(/\(.*?\)/g, '').trim() || s;
  }
  function plainValue(name, v) {
    const s = String(name || '');
    if (typeof v === 'string' && /\d+\/\d+/.test(v)) { const [a, b] = v.split('/').map(Number); return b ? `${+(a / b * 100).toFixed(2)}%` : v; }
    if (typeof v === 'string') return v;
    if (/횟수|회차/.test(s)) return `${num(v)}회`;
    if (/일수|기간|남은 날|일\)|경과/.test(s) && !/요금/.test(s)) return `${num(v)}일`;
    if (/비율/.test(s)) return `${v}%`;
    return `${won(v)}원`;
  }
  function plainSrc(src) {
    if (!src) return h('span', { class: 'ps ps-none', text: '출처 확인 안 됨' });
    if (src.type === 'user') return h('span', { class: 'ps', text: '내가 적은 내용' });
    if (src.type === 'line') return h('span', { class: 'ps ps-law', text: '공식 기준' });
    if (src.type === 'evidence') return h('span', { class: 'ps ps-my', text: '내 자료 · ' + baseName(src.relPath || src.docName) });
    if (src.type === 'derived') return h('span', { class: 'ps ps-calc', text: '자동 계산' });
    return h('span', { class: 'ps', text: '기타' });
  }
  const shortDate = (d) => (d ? String(d).replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y, m, dd) => `${y}년 ${+m}월 ${+dd}일`) : '');
  const plainIndustry = (s) => { const m = String(s || '').match(/\(([^)]+)\)/); return m ? m[1] : String(s || ''); };

  // a "show the source" toggle; O key toggles the one in the visible scene
  function sourceToggle(label, panel) {
    const btn = h('button', { type: 'button', class: 'src-toggle', 'aria-expanded': 'false' }, h('span', { class: 'st-ic', text: '▸' }), label);
    panel.hidden = true; panel.classList.add('src-panel');
    btn.addEventListener('click', () => { panel.hidden = !panel.hidden; btn.setAttribute('aria-expanded', String(!panel.hidden)); btn.classList.toggle('open', !panel.hidden); });
    return [btn, panel];
  }
  addEventListener('keydown', (e) => {
    if ((e.key === 'o' || e.key === 'O') && e.target.tagName !== 'TEXTAREA') { const b = document.querySelector('.scene.on .src-toggle'); if (b) b.click(); }
  });
  function rawQuote(row) {
    const cols = String(row.text || '').split(' | ');
    return h('div', { class: 'raw' },
      h('div', { class: 'raw-head' }, h('span', { class: 'chip ' + (row.badge === '법령' || row.edition === 'law' ? 'chip-err' : 'chip-accent'), text: row.badge === '법령' || row.edition === 'law' ? '법률' : '공정위 기준' }),
        row.edition === 'previous' ? h('span', { class: 'chip chip-warn', text: '바뀌기 전 기준' }) : null, lineChip(row.relPath, row.line)),
      cols.length >= 4 ? h('p', { class: 'raw-text' }, h('span', { class: 'dim', text: cols[2] }), h('br'), h('b', { text: cols[3] })) : h('p', { class: 'raw-text', text: row.text }));
  }

  // ---------------------------------------------------------------- scene 4: the official standard, in plain words
  function renderRows(r) {
    if (!r.status) return;
    available.add('rows');
    const rows = r.rows || [];
    const basis = rows.filter((x) => x.role === 'basis');
    const main = basis[0] || rows.find((x) => x.role === 'law') || rows[0];
    const body = $('rowsBody');
    const st = r.settlement || (r.editionSettlements || [])[0]?.settlement || (r.scenarios || [])[0]?.settlement || {};
    if (!main) {
      put(body, h('div', { class: 'plain-card big' }, h('p', { class: 'pc-k', text: r.status === '적용 대상 아님' ? '이 경우는 공식 기준을 적용할 수 없어요' : '맞는 기준을 찾지 못했어요' }), h('p', { class: 'pc-v', text: plain(r.statusReason) })));
      return;
    }
    const s = r.structured || {};
    const en = r.editionNotice || {};
    const myCase = h('div', { class: 'plain-card' }, h('p', { class: 'pc-k', text: '내 경우' }),
      h('p', { class: 'pc-v' }, s.industryCandidates && s.industryCandidates[0] ? h('b', { text: plainIndustry(s.industryCandidates[0]) + ' · ' }) : null, plain(main.reason || r.statusReason)));
    const how = h('div', { class: 'plain-card' }, h('p', { class: 'pc-k', text: '기준이 정한 계산 방법' }), h('p', { class: 'pc-v', text: framePlain(st.frame) }));
    const which = en.needsCheck
      ? h('div', { class: 'plain-card warn' }, h('p', { class: 'pc-k', text: '어느 기준인가요?' }), h('p', { class: 'pc-v', text: `계약은 기준이 바뀌기 전에, 취소는 ${shortDate(en.revisionDate)} 기준이 바뀐 뒤에 했어요. 그래서 바뀌기 전과 후의 기준을 함께 보여 드려요.` }))
      : h('div', { class: 'plain-card' }, h('p', { class: 'pc-k', text: '어느 기준인가요?' }), h('p', { class: 'pc-v' }, main.edition === 'law' ? '관련 법률 조항' : `공정거래위원회 「소비자분쟁해결기준」 · ${shortDate(main.effectiveDate || en.revisionDate)}부터 적용 중인 최신 기준`));
    const shown = (basis.length ? basis : [main]).concat(rows.filter((x) => x.role === 'law' && x !== main).slice(0, 2));
    const [btn, panel] = sourceToggle('기준 원문 보기', h('div', {}, shown.map(rawQuote), h('p', { class: 'raw-note', text: '원문 그대로입니다. 파일 이름과 줄 번호로 직접 확인할 수 있어요.' })));
    put(body, h('div', { class: 'plain-grid' }, myCase, how, which), btn, panel);
  }

  // ---------------------------------------------------------------- scene 5: the amount
  function steps(st) {
    const inputs = st.inputs || [];
    const out = inputs.filter((i) => !/^위약금$/.test(i.name)).map((i) => ({ k: plainName(i.name), v: plainValue(i.name, i.value), src: i.source }));
    // 이용 비례: spell out "쓴 만큼 빼는 돈" and the penalty so a reader can follow the subtraction
    if (st.frame === '이용 비례 공제') {
      const base = inputs.find((i) => /이용료|결제|납부/.test(i.name))?.value;
      const total = inputs.find((i) => /계약상|계약 일수|계약 기간|계약 횟수/.test(i.name))?.value;
      const used = inputs.find((i) => /경과|이용한|사용한/.test(i.name))?.value;
      const pen = inputs.find((i) => /^위약금$/.test(i.name));
      if ([base, total, used].every((x) => typeof x === 'number') && total > 0) {
        // the code rounds once at the end; show the deduction that makes the listed lines add up to the amount
        const exact = base * used / total;
        const fit = typeof st.amount === 'number' ? base - (pen ? pen.value : 0) - st.amount : null;
        const shown = fit != null && Math.abs(fit - exact) < 1 ? fit : Math.round(exact);
        out.push({ k: '쓴 만큼 빼는 돈', v: `− ${won(shown)}원`, src: { type: 'derived' }, calc: true });
      }
      if (pen) out.push({ k: '위약금', v: `− ${won(pen.value)}원`, src: pen.source, calc: true });
    }
    return out;
  }
  function stepList(st) {
    return h('ol', { class: 'steps-plain' }, steps(st).map((x, k) => h('li', { class: x.calc ? 'calc' : '', style: `transition-delay:${0.1 + k * 0.1}s` },
      h('span', { class: 'sp-k', text: x.k }), h('span', { class: 'sp-v', text: x.v }), plainSrc(x.src))),
      h('li', { class: 'total-line' }, h('span', { class: 'sp-k', text: amountPlain(st) }), h('span', { class: 'sp-v', text: won(st.amount) + '원' }), h('span')));
  }
  function detailPanel(sts) {
    return h('div', {}, sts.map(({ title, st }) => h('div', { class: 'raw' },
      title ? h('div', { class: 'raw-head' }, h('b', { text: title })) : null,
      st.formulaText ? h('p', { class: 'formula-sm', text: st.formulaText }) : null,
      h('ul', { class: 'src-list' }, (st.inputs || []).map((i) => h('li', {}, h('span', { text: i.name }), h('b', { text: num(i.value) }), srcChip(i.source)))))),
      h('p', { class: 'raw-note', text: '계산은 AI가 아니라 프로그램 코드가 했어요. 출처를 확인하지 못한 숫자가 하나라도 있으면 금액을 내지 않아요.' }));
  }
  function verdictLine(st) {
    const d = st.difference;
    if (st.vendorOffer == null || d == null) return null;
    const pen = st.amountLabel === '기준 위약금';
    if (d === 0) return h('p', { class: 'verdict same', text: '업체 제시액이 기준과 같아요.' });
    if (pen) return h('p', { class: 'verdict ' + (d > 0 ? 'bad' : 'ok') }, d > 0 ? ['업체가 기준보다 ', h('b', { text: won(d) + '원' }), ' 더 청구했어요'] : ['업체 청구액이 기준보다 ', h('b', { text: won(-d) + '원' }), ' 적어요']);
    return h('p', { class: 'verdict ' + (d > 0 ? 'bad' : 'ok') }, d > 0 ? ['업체가 기준보다 ', h('b', { text: won(d) + '원' }), ' 적게 제시했어요'] : ['업체 제시액이 기준보다 ', h('b', { text: won(-d) + '원' }), ' 많아요']);
  }
  function renderCalc(r) {
    if (!r.status) return;
    const body = $('calcBody');
    const st = r.settlement;
    const eds = (r.editionSettlements || []).filter((e) => e.settlement && !e.settlement.withheld && e.settlement.amount != null);
    const scs = (r.scenarios || []).filter((e) => e.settlement); // withheld branches stay visible as "확인 필요"
    available.add('calc');
    if (r.status === '적용 대상 아님') {
      put(body, h('div', { class: 'plain-card big' }, h('p', { class: 'pc-k', text: '이 경우는 계산하지 않아요' }), h('p', { class: 'pc-v', text: plain(r.statusReason) })));
      return;
    }
    if (st && !st.withheld && st.amount != null) {
      const pen = st.amountLabel === '기준 위약금';
      const [btn, panel] = sourceToggle('계산식과 출처 자세히 보기', detailPanel([{ st }]));
      put(body, 
        h('div', { class: 'compare' },
          st.vendorOffer != null ? h('div', { class: 'cmp vendor' }, h('p', { class: 'l', text: pen ? '업체가 청구한 금액' : '업체가 주겠다는 금액' }), h('p', { class: 'v', text: won(st.vendorOffer) + '원' })) : null,
          st.vendorOffer != null ? h('div', { class: 'cmp-arrow', text: '→' }) : null,
          h('div', { class: 'cmp std' }, h('p', { class: 'l', text: amountPlain(st) }), h('p', { class: 'v', text: won(st.amount) + '원' }))),
        verdictLine(st),
        h('div', { class: 'calc-lower' }, h('div', {}, h('p', { class: 'sub-h', text: '이렇게 계산했어요' }), stepList(st)), h('div', { class: 'calc-side' }, btn, panel)));
      return;
    }
    if (eds.length || scs.length) {
      const items = eds.length
        ? eds.map((e) => ({ title: e.edition === 'previous' ? '바뀌기 전 기준이면' : '최신 기준이면', sub: `${shortDate(e.effectiveDate)}부터 적용`, st: e.settlement }))
        : scs.map((e) => ({ title: e.label, sub: e.condition, st: e.settlement }));
      const [btn, panel] = sourceToggle('계산식과 출처 자세히 보기', detailPanel(items.map((x) => ({ title: x.title, st: x.st }))));
      put(body, 
        h('div', { class: 'split' }, items.map((x) => { const ok = !x.st.withheld && x.st.amount != null; return h('div', { class: 'cmp std' + (x === items[0] ? '' : ' alt') }, h('p', { class: 'l', text: x.title }), h('p', { class: 'v' + (ok ? '' : ' v-tbd'), text: ok ? won(x.st.amount) + '원' : '확인 필요' }), h('p', { class: 'cmp-sub', text: ok ? `${amountPlain(x.st)} · ${x.sub || ''}` : plain(x.st.withheldReason || x.sub || '') })); })),
        h('div', { class: 'split' }, items.map((x) => (!x.st.withheld && x.st.amount != null ? stepList(x.st) : h('div', { class: 'plain-card' }, h('p', { class: 'pc-k', text: '이 경우' }), h('p', { class: 'pc-v', style: 'font-size:20px', text: plain(x.sub || '') }))))),
        h('p', { class: 'verdict same', text: eds.length ? '어느 기준을 적용할지는 계약 내용과 날짜를 함께 봐야 해서, 하나로 정하지 않고 둘 다 보여 드려요.' : '조건에 따라 금액이 달라져요. 내 경우에 맞는 쪽을 확인해 보세요.' }),
        h('div', { class: 'calc-side' }, btn, panel));
      return;
    }
    const miss = (st && st.missingInputs) || (r.structured && r.structured.missing) || [];
    put(body, h('div', { class: 'plain-card big warn' }, h('p', { class: 'pc-k', text: '아직 금액을 말씀드리기 어려워요' }), h('p', { class: 'pc-v', text: plain((st && st.withheldReason) || r.statusReason || '확인되지 않은 숫자가 있어서 계산하지 않았어요.') }),
      miss.length ? h('p', { class: 'pc-miss' }, '이것만 알려 주시면 계산할 수 있어요: ', miss.map((m) => h('span', { class: 'chip chip-line', text: m }))) : null));
  }

  // ---------------------------------------------------------------- scene 6: what to send, what to do next
  function renderMessage(r) {
    if (r.partial || !r.message) return;
    available.add('message');
    const copy = h('button', { type: 'button', class: 'copy-btn', text: '메시지 복사하기' });
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(r.message); copy.textContent = '복사했어요'; } catch { copy.textContent = '복사하지 못했어요'; }
      setTimeout(() => { copy.textContent = '메시지 복사하기'; }, 1800);
    });
    const list = (r.checklist || []).map((c) => h('li', { text: c.item.replace(/\(참고 자료\)/, '') }));
    put($('messageBody'), h('div', { class: 'msg-grid' },
      h('div', { class: 'msg-col' }, h('div', { class: 'msg', text: r.message }), h('div', { class: 'msg-actions' }, copy, h('span', { class: 'msg-note', text: '확인된 숫자와 기준만 넣었어요. 그대로 보내도 돼요.' }))),
      h('div', { class: 'next' },
        h('h4', { text: '업체가 답이 없거나 거절하면' }),
        h('ol', { class: 'next-steps' },
          h('li', {}, h('b', { text: '답장을 저장해 두세요' }), h('span', { text: '문자·메신저·메일 모두 증거가 돼요.' })),
          h('li', {}, h('b', { text: '1372 소비자상담센터에 상담' }), h('span', { text: '전화 1372 또는 온라인으로 상담받을 수 있어요.' })),
          h('li', {}, h('b', { text: '소비자24에서 피해구제 신청' }), h('span', { text: '한국소비자원이 업체와의 합의를 도와줘요.' }))),
        list.length ? h('div', { class: 'check' }, h('h5', { text: '접수할 때 챙길 것' }), h('ul', {}, list)) : null)),
      h('p', { class: 'disclaimer', text: '공식 권고 기준을 적용한 결과예요. 법률 자문은 아니며, 개별 계약 내용에 따라 달라질 수 있어요.' }));
  }

  window.__demoRender = (r) => { lastResult = r; render(r); };
  $('runBtn').addEventListener('click', run);
  init();
})();
