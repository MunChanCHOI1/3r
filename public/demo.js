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
    if (n === 'rows') return buddy('search', '이 줄이 공식 기준이에요. 파일과 줄 번호를 확인해 보세요.', { tag: 'AutoRAG 검색' });
    if (n === 'calc') return st.amount != null && !st.withheld ? buddy('calc', '계산은 모델이 아니라 코드가 했어요. 숫자마다 출처가 있어요.', { tag: '코드' }) : buddy('question', '출처 없는 숫자가 있어서 계산을 멈췄어요.');
    if (n === 'message') return buddy('write', '검증을 통과한 값만 넣어서 썼어요. 그대로 보내면 돼요.', { tag: 'Qwen API' });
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
    busy = true; running = true; lastResult = null; $('runBtn').disabled = true;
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
        result: (r) => { lastResult = r; running = false; render(r); buddyDone(r); },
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

  function renderEvidence(r) {
    const ev = r.evidence;
    const body = $('evidenceBody');
    if (!ev) {
      if (mode === 'mock') { body.replaceChildren(h('p', { class: 'empty-note', text: 'mock 모드에서는 내 자료 탐색을 하지 않습니다. 실제 모드에서 AutoRAG Agent가 연결된 폴더를 직접 열어 찾은 줄이 여기에 나옵니다.' })); available.add('evidence'); }
      else available.delete('evidence');
      return;
    }
    available.add('evidence');
    const found = ev.found || [];
    const byFile = new Map();
    for (const x of found) { if (!byFile.has(x.relPath)) byFile.set(x.relPath, { name: x.name || baseName(x.relPath), kind: x.kind, lines: [] }); byFile.get(x.relPath).lines.push(x); }
    const files = [...byFile.values()].slice(0, 4).map((f) => h('div', { class: 'ev-file' },
      h('h4', {}, h('span', { class: 'chip chip-violet', text: f.kind || '문서' }), f.name),
      h('ol', {}, f.lines.sort((a, b) => a.line - b.line).slice(0, 4).map((x) => h('li', {}, h('b', { text: String(x.line) }), x.text)))));
    const facts = (ev.facts || []).slice(0, 7).map((f) => h('div', { class: 'fact' },
      h('dt', { text: f.label || f.field }),
      h('dd', {}, h('span', { text: factVal(f) }), f.source ? srcChip({ type: 'evidence', ...f.source }) : null)));
    body.replaceChildren(found.length
      ? h('div', { class: 'ev-grid' }, h('div', { class: 'ev-files' }, files), h('dl', { class: 'facts' }, facts.length ? facts : h('p', { class: 'empty-note', text: '원문 대조를 통과한 사실이 없습니다.' })))
      : h('p', { class: 'empty-note', text: ev.note || '내 자료에서 관련 문서를 찾지 못해 입력 문장만 사용했습니다.' }));
    const conf = ev.conflicts || [];
    if (conf.length) body.append(h('p', { class: 'withheld', style: 'margin-top:18px;font-size:20px' }, h('b', { text: '내 자료와 입력이 다름: 확인 필요' }), conf.map((c) => c.label || c.field).join(', ')));
  }
  function factVal(f) {
    const v = f.value ?? f.display ?? f.evidenceValue;
    if (typeof v === 'number') return /amount|Paid|Offer|Cost|deposit|price/i.test(f.field || '') ? won(v) + '원' : num(v);
    return String(v ?? '');
  }

  function renderRows(r) {
    const rows = r.rows || [];
    if (!rows.length && !r.status) return;
    available.add('rows');
    const basis = rows.find((x) => x.role === 'basis') || rows[0];
    const body = $('rowsBody');
    if (!basis) { body.replaceChildren(h('p', { class: 'empty-note', text: r.statusReason || '원문 대조를 통과한 행이 없습니다.' })); return; }
    const cols = String(basis.text || '').split(' | ');
    const quote = cols.length >= 4
      ? h('div', { class: 'quote' }, h('span', { class: 'cell dim', text: cols[0] }), h('span', { class: 'cell', text: cols[2] }), h('span', { class: 'cell sol', text: cols[3] }))
      : h('div', { class: 'quote', text: basis.text });
    const en = r.editionNotice || {};
    const edition = en.needsCheck
      ? h('div', { class: 'edition', style: 'border-color:#f0a43a;background:#fff7e6' }, h('span', { class: 'chip chip-warn', text: '적용 판 확인 필요' }), en.label || '계약일과 해지일이 개정 전후에 걸쳐 두 판을 나란히 보입니다.')
      : h('div', { class: 'edition' }, h('span', { class: 'chip chip-ok', text: '현행판' }), `${basis.noticeNo || ''} · 시행 ${basis.effectiveDate || ''}`, en.revisionDate ? h('span', { class: 'chip chip-line', text: `개정일 ${en.revisionDate} 이후 계약` }) : null);
    const others = rows.filter((x) => x !== basis).slice(0, 3);
    body.replaceChildren(
      h('div', { class: 'row-main' },
        h('div', { class: 'row-tags' }, h('span', { class: 'chip ' + (basis.badge === '법령' ? 'chip-err' : 'chip-accent'), text: basis.badge || '권고 고시' }), basis.verdict ? h('span', { class: 'chip chip-ok', text: basis.verdict }) : null, lineChip(basis.relPath, basis.line)),
        quote,
        basis.reason ? h('p', { class: 'row-why', text: '왜 이 줄인가: ' + basis.reason }) : null),
      edition,
      others.length ? h('div', { class: 'others' }, '함께 확인한 줄', others.map((x) => h('span', { class: 'chip chip-line', text: `${x.badge || ''} ${baseName(x.relPath)}:${x.line}` }))) : null);
  }

  function renderCalc(r) {
    const st = r.settlement;
    if (!st && !(r.editionSettlements || []).length) return;
    available.add('calc');
    const body = $('calcBody');
    if (!st || st.withheld || st.amount == null) {
      body.replaceChildren(h('div', { class: 'withheld' }, h('b', { text: '금액을 내지 않았습니다' }), (st && st.withheldReason) || r.statusReason || '출처를 확인하지 못한 숫자가 있어 계산하지 않습니다.'));
      return;
    }
    const isPenalty = st.amountLabel === '기준 위약금';
    const rows = (st.inputs || []).map((i, k) => h('tr', { style: `transition-delay:${0.15 + k * 0.12}s` }, h('td', { text: i.name }), h('td', { class: 'v', text: num(i.value) }), h('td', {}, srcChip(i.source))));
    const diff = st.difference;
    body.replaceChildren(h('div', { class: 'calc-grid' },
      h('div', { style: 'display:grid;gap:16px' },
        st.formulaText ? h('div', { class: 'formula', text: st.formulaText }) : null,
        h('table', { class: 'inputs' }, h('tbody', {}, rows)),
        st.altNote ? h('p', { style: 'font-size:17px;color:#6b6b75', text: st.altNote }) : null),
      h('div', { class: 'totals' },
        h('div', { class: 'total big' }, h('div', { class: 'l', text: st.amountLabel || '기준 환급액' }), h('div', { class: 'v', text: won(st.amount) + '원' })),
        st.vendorOffer != null ? h('div', { class: 'total' }, h('div', { class: 'l', text: isPenalty ? '업체가 청구한 금액' : '업체가 제시한 금액' }), h('div', { class: 'v', text: won(st.vendorOffer) + '원' })) : null,
        diff != null ? h('div', { class: 'total diff' + (diff < 0 ? ' neg' : '') }, h('div', { class: 'l', text: diff >= 0 ? (isPenalty ? '기준보다 더 청구한 금액' : '기준보다 덜 준 금액') : '기준보다 많이 준 금액' }), h('div', { class: 'v', text: (diff >= 0 ? '+' : '−') + won(Math.abs(diff)) + '원' })) : null)));
  }

  function renderMessage(r) {
    if (r.partial || !r.message) return;
    available.add('message');
    const list = (r.checklist || []).map((c) => h('li', {}, h('span', {}, c.item, c.official === false ? h('span', { class: 'to', text: ' (참고 자료)' }) : null)));
    $('messageBody').replaceChildren(h('div', { class: 'msg-grid' },
      h('div', { class: 'msg', text: r.message }),
      h('div', { class: 'check' }, h('h4', { text: '1372 · 소비자24 접수 준비표' }), h('ul', { style: 'display:grid;gap:8px' }, list))));
  }

  $('runBtn').addEventListener('click', run);
  init();
})();
