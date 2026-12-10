// 3R front end. No framework, no build step. All server data is placed with textContent.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const won = (n) => (typeof n === 'number' && isFinite(n) ? n.toLocaleString('ko-KR') + '원' : null);
  const num = (n) => (typeof n === 'number' ? n.toLocaleString('ko-KR') : String(n));
  const msText = (ms) => (ms == null ? '' : ms >= 10000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms).toLocaleString('ko-KR') + 'ms');
  const clock = (ms) => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const EDITION = { current: '현행판', previous: '직전판', law: '법령', continuing: '계속거래 고시' };
  // Source chips carry a kind word (원문 / 내 자료 / 사용자 입력) so the three kinds read the same everywhere, not by colour alone.
  const lnPart = (line) => (line != null && line !== '' ? h('span', { class: 'ln-no', text: ':' + line }) : null);
  const srcChip = (relPath, line) => h('span', { class: 'src', title: '고시·법령 원문 파일과 줄 번호' }, h('span', { class: 'k', text: '원문' }), String(relPath || ''), lnPart(line));
  const baseName = (p) => String(p || '').split('/').pop();
  const myChip = (src) => h('span', { class: 'src src-my', title: '내 자료' + (src.kind ? ' · ' + src.kind : '') + (src.relPath ? ' · ' + src.relPath : '') }, h('span', { class: 'k', text: '내 자료' }), src.docName || baseName(src.relPath || src.doc) || '', lnPart(src.line));
  const userChip = () => h('span', { class: 'src src-user', title: '내 자료에서 확인되지 않아 입력 문장의 값을 그대로 썼습니다' }, h('span', { class: 'k', text: '사용자 입력' }), '자료 없음');
  // thousands separators for display only (years, dates and file names are left alone)
  const fmtNums = (t) => String(t ?? '').replace(/(?<![\w.,\-:/#])\d{4,}(?![\w\-.:/년])/g, (m) => Number(m).toLocaleString('ko-KR'));
  const PURPOSE = { 'cross-check': '함께 확인할 조항 찾기', retrieve: '고시·법령 검색', recordReport: '결과 저장', ask: '후속 질문', 'follow-up': '후속 질문' };
  const purposeText = (p) => (p == null || p === '' ? '(용도 미기재)' : PURPOSE[p] || String(p));
  const gosiText = (noticeNo, effectiveDate) => [noticeNo, effectiveDate ? '시행 ' + effectiveDate : null].filter(Boolean).join(' · ');

  // Display guard for model-written text: flag CJK ideographs, never alter the text.
  const HANJA = /[\u4E00-\u9FFF]/;
  const hanjaNote = (...texts) => (texts.some((t) => t && HANJA.test(String(t))) ? h('span', { class: 'hanja-note', role: 'note', text: '자동 작성된 글에 한글이 아닌 문자가 섞여 있어 쓰기 전에 확인이 필요합니다' }) : null);
  const isPenalty = (st) => !!st && st.amountLabel === '기준 위약금';
  const isLawBasis = (st) => !!st && st.basisType === 'law';
  // Generic label: whatever settlement.amountLabel says (기준 환급액 / 기준 위약금 / 기준 받을 금액 / future labels),
  // followed by "(공정위 고시 기준)" unless the basis is a statute.
  const amountShortOf = (st) => (isLawBasis(st) ? '법령상 반환 기준' : String((st && st.amountLabel) || '기준 환급액').replace(/\s*\(.*\)\s*$/, ''));
  const amountLabelOf = (st) => (isLawBasis(st) ? '법령상 반환 기준' : amountShortOf(st) + '(공정위 고시 기준)');
  const vendorLabelOf = (st) => (isPenalty(st) ? '업체 청구액' : '업체 제시액');
  const diffLabelOf = (st) => (isPenalty(st) ? `차이 (업체 청구액 − ${amountShortOf(st)})` : `차이 (${amountShortOf(st)} − 업체 제시액)`);
  const DISCLAIMER = '권고 기준 적용 결과이며 법률 자문이 아님';
  const pending = (text) => h('p', { class: 'pending', role: 'status' }, h('span', { class: 'chip chip-warn', text: '작성 중' }), text);

  // ---------- steps ----------
  const MY_STEP = ['mydata', '내 자료 탐색', 'AutoRAG Agent', 'violet'];
  const STEPS = [
    ['structure', '질문 구조화', 'Qwen', 'accent'],
    ['retrieve', '기준 행 검색', 'AutoRAG 검색', 'teal'],
    ['edition', '적용 판 확인', '코드', ''],
    ['lawcheck', '법령 점검', '코드', ''],
    ['judge', '행 판별·숫자 추출', 'Qwen', 'accent'],
    ['verify', '원문 대조', '코드', ''],
    ['settle', '정산', '코드', ''],
    ['message', '메시지 작성', 'Qwen', 'accent'],
    ['report', '결과 저장', 'AutoRAG 검색', 'teal'],
  ];
  const stepEls = new Map();
  let stepStart = new Map();
  let runStart = 0, ticker = null;
  function buildSteps(useMy) {
    const ol = $('steps'); ol.textContent = ''; stepEls.clear(); stepStart = new Map();
    (useMy ? [MY_STEP, ...STEPS] : STEPS).forEach(([key, label, who, tone], i) => {
      const st = h('span', { class: 'st', text: '대기' });
      const li = h('li', { 'data-state': 'idle' }, h('span', { class: 'no', text: String(i + 1) }), h('span', { class: 'lb', text: label }),
        h('span', { class: 'chip' + (tone ? ' chip-' + tone : ''), text: who }), st);
      if (key === 'mydata') li.append(h('span', { class: 'live', id: 'myLive', text: '실행하면 AutoRAG Agent가 연결된 폴더의 파일을 직접 열어 봅니다.' }));
      ol.append(li); stepEls.set(key, { li, st });
    });
    $('totalMs').textContent = '';
  }
  function onStep(s) {
    let e = stepEls.get(s.step);
    if (!e) { // a step the UI does not know yet: append it
      const st = h('span', { class: 'st' });
      const li = h('li', {}, h('span', { class: 'no', text: String(stepEls.size + 1) }), h('span', { class: 'lb', text: s.label || s.step }), h('span', { class: 'chip', text: '코드' }), st);
      $('steps').append(li); e = { li, st }; stepEls.set(s.step, e);
    }
    const already = s.state === 'start' && e.li.dataset.state === 'start' && stepStart.has(s.step); // started on the page (mydata)
    e.li.dataset.state = s.state;
    if (already) return;
    if (s.state === 'start') { stepStart.set(s.step, performance.now()); e.st.textContent = '진행 중'; }
    else { stepStart.delete(s.step); e.st.textContent = s.state === 'error' ? '오류' : msText(s.ms) || '완료'; }
    if (s.summary) { let sm = e.li.querySelector('.sum'); if (!sm) { sm = h('span', { class: 'sum' }); e.li.append(sm); } sm.textContent = fmtNums(s.summary); sm.title = fmtNums(s.summary); }
    if (s.step === 'mydata' && s.state !== 'start') { const lv = $('myLive'); if (lv) lv.remove(); endAgentPending(); }
    userProgress();
  }
  // ---------- user-facing progress line (plain Korean, driven by real step events) ----------
  const HUMAN = { mydata: ['내 자료에서 계약서·영수증·문자를 찾는 중', 'AutoRAG Agent', 'violet'], structure: ['질문 내용을 정리하는 중', 'Qwen', 'accent'],
    retrieve: ['공정위 기준표에서 해당 줄을 찾는 중', 'AutoRAG', 'teal'], edition: ['날짜로 어느 판의 기준이 맞는지 확인하는 중'], lawcheck: ['관련 법령을 확인하는 중'],
    judge: ['기준 줄과 숫자를 읽는 중', 'Qwen', 'accent'], verify: ['인용이 원문과 같은지 대조하는 중'], settle: ['금액을 계산하는 중'],
    message: ['업체에 보낼 메시지를 쓰는 중', 'Qwen', 'accent'], report: ['결과를 정리하는 중'] };
  function userProgress() {
    const box = $('userProgress'); if (!box) return;
    const keys = [...stepStart.keys()];
    const k = keys[keys.length - 1];
    const [text, tag, tone] = (k && HUMAN[k]) || [stepEls.size && [...stepEls.values()].every((e) => e.li.dataset.state === 'done') ? '마무리하는 중' : '시작하는 중'];
    const done = [...stepEls.values()].filter((e) => e.li.dataset.state === 'done').length;
    $('upText').textContent = text;
    const tg = $('upTag'); tg.hidden = !tag; if (tag) { tg.textContent = tag; tg.className = 'chip chip-' + tone; }
    $('upCount').textContent = `${done}/${stepEls.size}단계 끝남`;
  }
  // live line of the exploration step: the latest progress text replaces the previous one
  let myLiveText = '';
  function onMyData(m) {
    if (m && typeof m.text === 'string' && m.text.trim()) {
      const t = m.text.replace(/\s+/g, ' ').trim();
      if (t !== myLiveText) feed('내 자료', t.slice(-90), 'violet');
      myLiveText = t;
    } else if (m) lastBeat = performance.now(); // heartbeat without text: connection alive, nothing new to show
    const lv = $('myLive'); if (!lv) return;
    lv.textContent = myLiveText ? myLiveText.slice(-150) : 'AutoRAG Agent가 폴더의 파일 목록을 보고 관련 문서를 여는 중입니다.';
  }
  // Event feed: only events that actually arrived over SSE (step, partial, mydata text, call). No percentages, no estimates.
  let lastEvent = 0, lastBeat = 0;
  function feed(kind, text, tone) {
    const box = $('liveBox'); if (!box) return;
    box.hidden = false; lastEvent = performance.now();
    const t = runStart ? Math.max(0, (lastEvent - runStart) / 1000) : 0;
    const li = h('li', {}, h('span', { class: 'ft mono', text: '+' + t.toFixed(0) + 's' }), h('span', { class: 'chip' + (tone ? ' chip-' + tone : ''), text: kind }), h('span', { class: 'fx', title: text, text }));
    const ol = $('evFeed'); ol.prepend(li); while (ol.children.length > 4) ol.lastElementChild.remove();
  }
  function currentStepName() {
    const names = [...stepStart.keys()].map((k) => { const e = stepEls.get(k); return e ? e.li.querySelector('.lb').textContent : k; });
    return names.length ? '지금: ' + names.join(', ') : '';
  }
  function startTicker() {
    runStart = performance.now(); stopTicker(); lastEvent = 0; lastBeat = 0;
    $('evFeed').textContent = ''; $('liveBox').hidden = false; $('liveBox').classList.remove('done'); $('liveAgo').textContent = '';
    ticker = setInterval(() => {
      const now = performance.now();
      for (const [k, t] of stepStart) stepEls.get(k).st.textContent = msText(now - t);
      $('totalMs').textContent = '경과 ' + Math.floor((now - runStart) / 1000) + '초';
      const ut = $('upTime'); if (ut) ut.textContent = Math.floor((now - runStart) / 1000) + '초';
      $('liveStep').textContent = currentStepName() || '서버 응답 대기';
      const ago = lastEvent ? Math.floor((now - lastEvent) / 1000) : Math.floor((now - runStart) / 1000);
      const beat = lastBeat && lastBeat > lastEvent ? ` · 연결 확인 ${Math.floor((now - lastBeat) / 1000)}초 전` : '';
      $('liveAgo').textContent = (lastEvent ? `마지막 이벤트 ${ago}초 전` : `첫 이벤트 기다리는 중 ${ago}초`) + beat;
    }, 250);
  }
  function stopTicker(finalMs) {
    if (ticker) clearInterval(ticker); ticker = null;
    if (finalMs != null) { $('totalMs').textContent = '전체 ' + (finalMs / 1000).toFixed(1) + 's'; $('liveStep').textContent = '끝남'; $('liveAgo').textContent = ''; $('liveBox').classList.add('done'); } // feed hides after a finished run
  }

  // ---------- call log ----------
  const KIND = { qwen: ['Qwen API', 'accent'], 'autorag-lite': ['AutoRAG 검색', 'teal'], 'autorag-agent': ['AutoRAG Agent', 'violet'], 'autorag-report': ['AutoRAG 저장', ''] };
  const seen = new Set();
  const counts = {};
  let lastSeq = 0;
  let agentPending = null;
  function startAgentPending(purpose) {
    endAgentPending();
    const t0 = performance.now();
    const el = h('span', { class: 'mono', text: '0:00' });
    const li = h('li', { class: 'pending-call' },
      h('div', { class: 'call-top' }, h('span', { class: 'seq', text: '…' }), h('span', { class: 'chip chip-violet', text: 'AutoRAG Agent' }), h('span', { class: 'res chip chip-warn', text: '진행 중' })),
      h('div', { class: 'call-purpose', text: purpose }), h('div', { class: 'call-meta' }, '경과 ', el, ' · 끝나면 소요 시간과 토큰이 기록됩니다'));
    $('callsPinned').prepend(li); $('callsEmpty').hidden = true; $('pinnedHead').hidden = false;
    agentPending = { li, timer: setInterval(() => { el.textContent = clock(performance.now() - t0); }, 500) };
  }
  function endAgentPending() { if (!agentPending) return; clearInterval(agentPending.timer); agentPending.li.remove(); agentPending = null; }
  function addCall(c) {
    if (!c || seen.has(c.seq)) return;
    seen.add(c.seq); lastSeq = Math.max(lastSeq, c.seq || 0);
    const [label, tone] = KIND[c.kind] || [c.kind || '호출', ''];
    counts[label] = (counts[label] || 0) + 1;
    const u = c.usage || {};
    const total = u.total_tokens ?? (u.prompt_tokens != null ? (u.prompt_tokens || 0) + (u.completion_tokens || 0) : null);
    const meta = [msText(c.ms) || null, total != null ? `토큰 ${num(total)}` + (u.prompt_tokens != null ? ` (입력 ${num(u.prompt_tokens)} · 출력 ${num(u.completion_tokens || 0)})` : '') : null,
      c.at ? new Date(c.at).toLocaleTimeString('en-GB') : null].filter(Boolean).join(' · ');
    const KCLS = { qwen: 'k-qwen', 'autorag-lite': 'k-lite', 'autorag-agent': 'k-agent', 'autorag-report': 'k-report' };
    const li = h('li', { class: (KCLS[c.kind] || '') + (c.ok ? '' : ' k-fail') },
      h('div', { class: 'call-top' }, h('span', { class: 'seq', text: '#' + c.seq }), h('span', { class: 'chip' + (tone ? ' chip-' + tone : ''), text: label }),
        c.model ? h('span', { class: 'call-model', text: c.model }) : null,
        c.meta && c.meta.mock ? h('span', { class: 'chip chip-missing', text: '모의' }) : null,
        h('span', { class: 'res chip ' + (c.ok ? 'chip-ok' : 'chip-err'), text: c.ok ? '성공' : '실패' })),
      h('div', { class: 'call-purpose', text: purposeText(c.purpose) }),
      meta ? h('div', { class: 'call-meta', text: meta }) : null,
      !c.ok && c.error ? h('div', { class: 'call-err', text: String(c.error).slice(0, 200) }) : null);
    // AutoRAG Agent calls stay pinned above the scrolling list
    if (c.kind === 'autorag-agent') { if (c.purpose === '내 자료 탐색') endAgentPending(); $('callsPinned').prepend(li); $('pinnedHead').hidden = false;
      const pin = $('callsPinned'); while (pin.children.length > 2) $('calls').prepend(pin.lastElementChild); } // keep the two latest pinned
    else $('calls').prepend(li);
    $('callsEmpty').hidden = true;
    const cc = $('callCounts'); cc.textContent = '';
    for (const [k, [lab, t]] of Object.entries(KIND)) if (counts[lab]) cc.append(h('span', { class: 'chip' + (t ? ' chip-' + t : ''), text: `${lab} ${counts[lab]}` }));
  }
  async function pollCalls() {
    try {
      const r = await fetch('/api/calls?since=' + lastSeq);
      if (!r.ok) return;
      const j = await r.json();
      (j.calls || []).forEach(addCall);
    } catch { /* offline: the SSE stream is the main path */ }
  }

  // ---------- SSE over fetch ----------
  // idleMs: abort when no SSE event (keep-alive comments do not count) arrives for that long.
  async function postSSE(url, body, handlers, idleMs = 120000) {
    const ac = new AbortController();
    let idle = null, timedOut = false;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => { timedOut = true; ac.abort(); }, idleMs); };
    arm();
    try {
      return await readSSE(url, body, handlers, ac.signal, arm);
    } catch (e) {
      if (timedOut) throw new Error(`${Math.round(idleMs / 1000)}초 동안 서버에서 새 진행 상황이 오지 않아 기다리기를 멈췄습니다. 네트워크를 확인하고 다시 실행해 주세요.`);
      throw e;
    } finally { clearTimeout(idle); }
  }
  async function readSSE(url, body, handlers, signal, arm) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('text/event-stream')) {
      let msg = '서버가 요청을 처리하지 못했습니다.';
      try { const j = await res.json(); if (j.error) msg = j.error; } catch { /* keep default */ }
      throw new Error(msg);
    }
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        let ev = 'message'; const data = [];
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trim());
        }
        if (!data.length) continue;
        let obj = null; try { obj = JSON.parse(data.join('\n')); } catch { continue; }
        arm();
        if (handlers[ev]) handlers[ev](obj);
      }
    }
  }

  // ---------- mode badge ----------
  function setMode(mode) {
    const b = $('modeBadge'); b.hidden = false;
    if (mode === 'mock') { b.className = 'chip chip-warn'; b.textContent = '연습용 예시 데이터(실제 호출 아님)'; }
    else { b.className = 'chip chip-ok'; b.textContent = '실제 호출'; }
  }

  // ---------- result rendering ----------
  function section(n, title, note, ...body) {
    n = null; // numbered markers removed in the consumer view; order is carried by group headings
    return h('section', { class: 'card' }, h('div', { class: 'sec-head' }, n ? h('span', { class: 'num', text: n }) : null, h('h2', { text: title }), note ? h('span', { class: 'sec-note', text: note }) : null), ...body);
  }
  function quoteBlock(text) {
    const segs = String(text || '').split(' | ');
    return h('blockquote', { class: 'quote' }, segs.map((s, i) => h('span', { class: 'seg' + (segs.length > 3 && i === segs.length - 1 && s.trim().startsWith('*') ? ' rem' : ''), text: s })));
  }
  function statusBanner(r) {
    const map = { '적용 가능': ['banner-ok', 'chip-accent'], '적용 대상 아님': ['banner-none', ''], '정보·근거 부족': ['banner-lack', 'chip-warn'], '검색 실패': ['banner-fail', 'chip-err'] };
    const [cls] = map[r.status] || ['banner-none'];
    const extra = r.status === '검색 실패' ? '검색이 끝나지 않았습니다. 근거가 없다는 뜻이 아닙니다. 잠시 뒤 다시 실행해 주세요.'
      : r.status === '적용 대상 아님' ? '이 사례는 소비자분쟁해결기준의 적용 대상이 아니어서 금액을 내지 않습니다. 상대방이 사업자인지, 거래 방식이 맞는지 확인해 주세요.'
      : r.status === '정보·근거 부족' ? '필요한 사실이나 근거 줄이 확인되지 않아 하나의 금액을 내지 않습니다. 아래 확인할 것과 미상 항목을 채우고 다시 실행해 주세요.' : null;
    const rd = r.status === '검색 실패' ? r.retrievalDiagnostic : null;
    const diag = rd ? `기준표 검색 ${num(rd.searches ?? 0)}회 · 찾은 줄 ${num(rd.hits ?? 0)}개 · 아직 못 찾아본 범위 ${num(rd.unsearched ?? 0)}곳` : null;
    const tc = Array.isArray(r.toConfirm) ? r.toConfirm.filter(Boolean) : [];
    return h('div', { class: 'banner ' + cls, role: 'status' },
      h('div', { class: 'b-title' }, h('span', { class: 'muted', text: '결과' }), r.status || '상태 없음'),
      r.statusReason ? h('div', { class: 'b-body' }, r.statusReason, hanjaNote(r.statusReason)) : null, extra ? h('div', { class: 'b-body', text: extra }) : null, diag ? h('div', { class: 'b-body mono', text: diag }) : null,
      tc.length ? h('div', { class: 'b-confirm' }, h('strong', { text: '확인할 것' }),
        h('ul', {}, tc.map((x) => h('li', { text: typeof x === 'string' ? x : x.text || x.item || JSON.stringify(x) }))), hanjaNote(...tc.map((x) => (typeof x === 'string' ? x : '')))) : null);
  }
  function editionBanner(r) {
    const n = r.editionNotice; if (!n) return null;
    if (n.datesUnknown && n.confirmDates && r.status !== '적용 대상 아님') return h('div', { class: 'banner banner-edition', role: 'alert' },
      h('div', { class: 'b-title', text: '날짜 확인 필요' }), h('div', { class: 'b-body', text: n.confirmDates }),
      (r.editionSettlements || []).length ? h('div', { class: 'b-body', text: '어느 판을 적용할지는 이 도구가 정하지 않으며, 하나의 금액 대신 두 판의 행과 금액을 나란히 보여 드립니다.' }) : null);
    if (!n.needsCheck) return null;
    const s = r.structured || {};
    const parts = [];
    if (s.contractDate) parts.push(`계약일 ${s.contractDate}은 개정 시행일 ${n.revisionDate} 이전이고`);
    const after = s.cancelDate ? `통보일 ${s.cancelDate}` : s.eventDate ? `예정일 ${s.eventDate}` : null;
    if (after) parts.push(`${after}은 그 이후입니다.`);
    return h('div', { class: 'banner banner-edition', role: 'alert' },
      h('div', { class: 'b-title', text: n.label || '적용 판 확인 필요' }),
      h('div', { class: 'b-body', text: (parts.length ? parts.join(', ') + ' ' : '') + '두 판의 해당 행이 서로 다릅니다. 어느 판을 적용할지는 이 도구가 정하지 않으며, 하나의 금액 대신 두 판의 행과 금액을 나란히 보여 드립니다.' }));
  }
  function structuredCard(r) {
    const s = r.structured; if (!s) return null;
    const F = [
      ['업종', (s.industryCandidates || []).join(', ') || null, true], ['결제 방식', s.paymentMethod], ['결제액', won(s.amountPaid)], ['업체 제시액', won(s.vendorOffer)],
      ['계약일', s.contractDate], ['이용 개시일', s.startDate], ['해지 통보일', s.cancelDate], ['예정일(행사일)', s.eventDate],
      ['계약 기간', s.contractDays != null ? num(s.contractDays) + '일' : null], ['경과 일수', s.elapsedDays != null ? num(s.elapsedDays) + '일' : null],
      ['예정일까지 남은 날', s.daysUntilEvent != null ? num(s.daysUntilEvent) + '일' : null], ['상대방', s.counterpartyType],
      ['이용량', s.usage], ['업체 주장', s.vendorClaim, true],
    ];
    const known = [], missing = new Set(s.missing || []);
    for (const [k, v, wide] of F) {
      if (v == null || v === '' || v === '미상') missing.add(k);
      else known.push(h('div', { class: String(v).length > (wide ? 16 : 22) ? 'wide' : null }, h('dt', { text: k }), h('dd', { text: v })));
    }
    return section(null, '제가 이해한 상황', '질문' + (r.evidence && (r.evidence.facts || []).length ? '과 내 자료' : '') + '에서 읽은 내용입니다. 없는 값은 추측하지 않습니다. 틀린 곳이 있으면 질문에 바로잡아 적고 다시 확인하세요.',
      h('dl', { class: 'kv' }, known),
      missing.size ? h('div', { class: 'missing-row' }, h('strong', { text: '모르는 항목' }), [...missing].map((m) => h('span', { class: 'chip chip-missing', text: m }))) : null);
  }
  function rowsCard(r) {
    const rows = r.rows || [];
    const body = rows.length ? rows.map((x) => h('article', { class: 'row-card' },
      h('div', { class: 'row-head' },
        h('span', { class: 'chip ' + (x.badge === '법령' ? 'chip-law' : 'chip-accent'), text: x.badge || '권고 고시' }),
        x.verdict ? h('span', { class: 'chip ' + (x.verdict === '해당' ? 'chip-ok' : 'chip-warn'), text: x.verdict }) : null,
        EDITION[x.edition] && x.edition !== 'law' ? h('span', { class: 'chip chip-line', text: EDITION[x.edition] }) : null,
        h('span', { class: 'ttl', text: x.title || '' }),
        h('span', { class: 'gosi', text: gosiText(x.noticeNo, x.effectiveDate) })),
      quoteBlock(x.text),
      h('div', { class: 'row-foot' }, srcChip(x.relPath, x.line), x.reason ? h('span', { text: x.reason }) : null, hanjaNote(x.reason))))
      : [h('p', { class: 'empty', text: r.status === '검색 실패' ? '검색 실패로 원문 행을 가져오지 못했습니다.' : '원문 대조를 통과한 행이 없습니다.' })];
    const d = r.discarded;
    const dis = d && (d.quotes || d.numbers) ? h('p', { class: 'discard note', text: `원문 대조에서 제외: 인용 ${d.quotes || 0}건, 숫자 ${d.numbers || 0}건. ` + (d.notes || []).join(' ') }) : null;
    return section(null, '공정위 기준 원문', '고시·법령 원문에서 그대로 옮긴 줄입니다. 파일 이름과 줄 번호로 직접 확인할 수 있습니다.', ...body);
  }
  function sourceCell(src) {
    if (!src) return h('span', { class: 'chip chip-err', text: '출처 없음' });
    if (src.type === 'user') return userChip();
    if (src.type === 'evidence') return myChip(src);
    if (src.type === 'line') return srcChip(src.relPath, src.line);
    if (src.type === 'derived') return h('span', { class: 'src src-derived', title: '위 값들로 코드가 계산한 값' }, h('span', { class: 'k', text: '계산' }), String(src.from || '위 값으로 계산'));
    return h('span', { class: 'chip chip-err', text: '출처 형식 미상' });
  }
  function settlementBody(st, { prefix = '', compact = false } = {}) {
    const label = prefix + amountLabelOf(st);
    const vendorLabel = vendorLabelOf(st);
    if (!st) return [h('div', { class: 'withheld' }, h('strong', { text: '금액을 내지 않았습니다' }))];
    const out = [];
    if (st.frame) out.push(h('div', { class: 'frame' }, '계산 방식: ', h('strong', { text: st.frame })));
    if (st.formulaText) out.push(h('div', { class: 'formula', text: st.formulaText }));
    // the table scrolls inside its own wrapper on narrow screens; the page never scrolls sideways
    if ((st.inputs || []).length) out.push(h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': '식에 쓴 값과 출처' }, h('table', { class: 'inputs' },
      h('thead', {}, h('tr', {}, h('th', { text: '식에 쓴 값' }), h('th', { class: 'val', text: '값' }), h('th', { text: '출처' }))),
      h('tbody', {}, st.inputs.map((i) => h('tr', {}, h('td', { text: i.name }), h('td', { class: 'val', text: num(i.value) }), h('td', {}, sourceCell(i.source))))))));
    if (st.withheld || st.amount == null) {
      out.push(h('div', { class: 'withheld', style: 'margin-top:12px' }, h('strong', { text: '금액을 내지 않았습니다' }), st.withheldReason || '식의 숫자 중 출처를 확인하지 못한 값이 있습니다.',
        (st.missingInputs || []).length ? h('div', { class: 'missing-row' }, h('strong', { text: '필요한 값' }), st.missingInputs.map((m) => h('span', { class: 'chip chip-missing', text: m }))) : null));
    } else if (compact) {
      out.push(h('div', { class: 'total' }, h('div', { class: 't-l', text: label }), h('div', { class: 't-v', text: won(st.amount) })));
    } else {
      out.push(h('div', { class: 'totals' },
        h('div', { class: 'total main' }, h('div', { class: 't-l', text: label }), h('div', { class: 't-v', text: won(st.amount) })),
        h('div', { class: 'total' }, h('div', { class: 't-l', text: vendorLabel }), h('div', { class: 't-v', text: won(st.vendorOffer) || '미상' }), h('div', { class: 't-s', text: st.vendorOfferSource && st.vendorOfferSource.type === 'evidence' ? '내 자료' : '' })),
        h('div', { class: 'total' }, h('div', { class: 't-l', text: diffLabelOf(st) }), h('div', { class: 't-v', text: won(st.difference) || '–' }))));
    }
    if (compact && !st.withheld && st.amount != null && st.vendorOffer != null) out.push(h('p', { class: 'note', text: `${vendorLabel} ${won(st.vendorOffer)}` + (st.difference != null ? ` · 차이 ${won(st.difference)}` : '') }));
    if (!st.withheld && st.amount != null) {
      if (st.amountAlt != null) out.push(h('p', { class: 'note alt' }, h('strong', { text: `다른 값: ${won(st.amountAlt)}` }),
        st.differenceAlt != null ? ` (이 값이면 차이 ${won(st.differenceAlt)})` : '', st.altNote ? ' · ' + st.altNote : ''));
      else if (st.altNote) out.push(h('p', { class: 'note', text: st.altNote }));
      const rd = st.rounding;
      if (rd && typeof rd.floor === 'number' && typeof rd.round === 'number') out.push(h('p', { class: 'note mono-note', text: `원 미만 처리: 버림 ${won(rd.floor)} · 반올림 ${won(rd.round)}` + (rd.floor === rd.round ? ' (같은 값)' : ' (원문에 처리 규정 없음, 버림 값을 표시)') }));
    } else if (st.altNote) out.push(h('p', { class: 'note', text: st.altNote }));
    return out;
  }
  function calcCard(r) {
    const n = r.editionNotice || {};
    let body;
    if ((r.editionSettlements || []).length) {
      body = [h('div', { class: 'cols2' }, r.editionSettlements.map((e) => h('div', { class: 'col' },
        h('div', { class: 'col-head' }, h('span', { class: 'chip ' + (e.edition === 'current' ? 'chip-accent' : 'chip-line'), text: EDITION[e.edition] || e.edition }), gosiText(e.noticeNo, e.effectiveDate)),
        e.row ? h('div', { style: 'margin-bottom:8px' }, srcChip(e.row.relPath, e.row.line)) : null,
        ...settlementBody(e.settlement, { prefix: `${EDITION[e.edition] || ''} 행을 적용한 `, compact: true })))),
      h('p', { class: 'note', text: (n.datesUnknown ? '해지·취소 통보일이나 예정일이 확인되기 전에는' : '적용 판이 확인되기 전에는') + ' 하나의 금액을 제시하지 않습니다. 두 값 모두 각 판의 원문 행에 적힌 숫자로 계산했습니다.' })];
    } else if ((r.scenarios || []).length) {
      body = [];
      if (r.settlement && r.settlement.withheld) body.push(h('div', { class: 'withheld', style: 'margin-bottom:12px' }, h('strong', { text: '확인 필요: 조건에 따라 달라집니다' }), r.settlement.withheldReason || ''));
      body.push(h('div', { class: 'cols2' }, r.scenarios.map((s) => h('div', { class: 'col' },
        h('div', { class: 'col-head' }, s.label), s.condition ? h('p', { class: 'note', style: 'margin:0 0 8px', text: s.condition }) : null,
        ...settlementBody(s.settlement, { compact: true })))));
    } else if (r.settlement) body = settlementBody(r.settlement);
    else body = [h('div', { class: 'withheld' }, h('strong', { text: '금액을 내지 않았습니다' }), r.statusReason || '')];
    const legend = h('div', { class: 'legend', role: 'note', 'aria-label': '출처 표시 안내' }, h('span', { class: 'muted', text: '출처' }),
      h('span', { class: 'lg' }, h('span', { class: 'src src-my' }, h('span', { class: 'k', text: '내 자료' }), '파일:줄'), '내 계약서·영수증 등의 줄'),
      h('span', { class: 'lg' }, h('span', { class: 'src' }, h('span', { class: 'k', text: '원문' }), '파일:줄'), '공정위 고시·법령의 줄'),
      h('span', { class: 'lg' }, h('span', { class: 'src src-user' }, h('span', { class: 'k', text: '사용자 입력' }), '자료 없음'), '질문에 적은 값(자료에서 못 찾음)'),
      h('span', { class: 'lg' }, h('span', { class: 'src src-derived' }, h('span', { class: 'k', text: '계산' })), '위 값으로 계산한 값'));
    return section(null, '계산 과정', '숫자마다 어디서 왔는지 표시했습니다.', legend, ...body);
  }
  function sideBySideCard(r) {
    const sb = r.sideBySide; if (!sb || !sb.current) return null;
    const col = (c, name, tone) => h('div', { class: 'col' },
      h('div', { class: 'col-head' }, h('span', { class: 'chip ' + tone, text: name }), gosiText(c.noticeNo, c.effectiveDate)),
      h('div', { style: 'margin-bottom:6px' }, h('span', { class: 'src', text: c.relPath })),
      h('ol', { class: 'sbs-rows' }, (c.rows || []).map((x) => {
        const segs = String(x.text || '').split(' | ');
        const main = segs.length >= 4 ? segs.slice(2, 4).join(' | ') : x.text;
        const rest = segs.length >= 4 ? [segs.slice(0, 2).join(' | '), segs.slice(4).join(' | ')].filter(Boolean).join(' | ') : '';
        return h('li', { class: x.isMine ? 'mine' : x.isNextBoundary ? 'next' : null, title: x.text },
          h('span', { class: 'ln', text: String(x.line) }),
          h('span', {}, x.isMine ? h('span', { class: 'chip chip-accent tag', text: '내 행' }) : null, x.isNextBoundary ? h('span', { class: 'chip chip-warn tag', text: '다음 경계' }) : null, main,
            rest ? h('details', {}, h('summary', { text: '줄 전체 보기' }), h('div', { class: 'cite', text: x.text })) : null));
      })));
    const cols = [col(sb.current, '현행판', 'chip-accent')];
    if (sb.previous) cols.push(col(sb.previous, '직전판', 'chip-line'));
    return section(null, '기준표에서 내 구간 보기', sb.previous ? '같은 업종 표의 현행판과 직전판을 나란히 놓았습니다' : '이 업종 표는 한 판만 있습니다',
      h('div', { class: sb.previous ? 'cols2' : null }, cols),
      sb.nextBoundary ? h('div', { class: 'boundary' }, sb.nextBoundary.text || `${sb.nextBoundary.date}부터 다음 행이 대응합니다.`,
        sb.nextBoundary.daysFromNow != null && !/일 뒤/.test(sb.nextBoundary.text || '') ? ` (오늘부터 ${sb.nextBoundary.daysFromNow}일 뒤)` : '') : null);
  }
  function lawCard(r) {
    const list = r.lawChecks || [];
    if (r.partial) return section(null, '관련 법령 점검', null, pending('여섯 가지 법령을 확인하고 있습니다. 금액 계산은 끝났습니다.'));
    if (!list.length) return null;
    const tone = { '적용 조건 충족': 'chip-ok', '해당 없음': '', '정보 부족': 'chip-warn' };
    return section(null, '관련 법령 점검', '여섯 가지 법령을 확인했습니다. 조건 충족은 적용된다는 뜻이 아니라 함께 볼 조문이라는 뜻입니다.',
      h('ol', { class: 'law' }, list.map((c, i) => h('li', {},
        h('span', { class: 'item', text: c.item }), h('span', {}, h('span', { class: 'chip ' + (tone[c.result] || ''), text: c.result })),
        h('span', { class: 'reason' }, c.reason || '', hanjaNote(c.reason, c.toConfirm), c.toConfirm ? h('div', { class: 'confirm', text: '확인할 것: ' + c.toConfirm }) : null),
        (c.rows || []).length ? h('details', { open: c.result === '적용 조건 충족' && i < 3 ? true : null }, h('summary', { text: `근거 조문 ${c.rows.length}줄` }),
          c.rows.map((x) => h('div', { class: 'cite' }, h('div', {}, srcChip(x.relPath, x.line), ' ', h('span', { class: 'muted', text: x.title || '' })), x.text))) : null))));
  }
  async function copyText(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    const old = btn.textContent; btn.textContent = ok ? '복사됨' : '복사하지 못했습니다'; setTimeout(() => { btn.textContent = old; }, 1600);
  }
  function messageCard(r) {
    if (r.partial) return section(null, '업체에 보낼 메시지', null, pending('메시지를 쓰고 있습니다. 원문과 확인된 근거와 위 계산 값만 넣습니다.'));
    if (!r.message) return section(null, '업체에 보낼 메시지', null, h('p', { class: 'empty', text: r.messageNote || '금액이나 근거를 주장하지 않는 상태라 메시지를 만들지 않았습니다.' }));
    const btn = h('button', { class: 'btn', type: 'button', text: '메시지 복사' }); btn.addEventListener('click', () => copyText(r.message, btn));
    const sec = section(null, '업체에 보낼 메시지', '원문과 확인된 근거만 넣었습니다. 복사해서 문자나 메일로 보내세요.', hanjaNote(r.message),
      r.messageMode === 'template' ? h('p', { class: 'tpl-note', role: 'note', text: '자동으로 쓴 문안이 확인을 통과하지 못해 기본 문안을 넣었습니다' }) : null, h('div', { class: 'msg', text: r.message }));
    sec.querySelector('.sec-head').append(h('span', { class: 'right' }, btn));
    return sec;
  }
  function checklistCard(r) {
    const list = r.checklist || []; if (!list.length) return null;
    return section(null, '접수 전에 준비할 것', '업체가 응하지 않으면 1372 소비자상담센터나 소비자24에 접수할 때 필요합니다',
      h('ul', { class: 'check' }, list.map((c) => h('li', {}, h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', { text: c.item }), h('span', { class: 'chip ' + (c.official ? 'chip-line' : 'chip-missing'), text: c.official ? '증빙' : '참고' })))));
  }

  // ---------- my data: what AutoRAG Agent brought back ----------
  const factValue = (f) => (typeof f.value === 'number' ? num(f.value) + (f.unit || '') : String(f.value ?? ''));
  function evidenceCard(r) {
    const ev = r.evidence; if (!ev) return null;
    const found = ev.found || [];
    const head = (note) => h('div', { class: 'sec-head' }, h('span', { class: 'chip chip-violet', text: 'AutoRAG Agent' }), h('h2', { text: '내 자료에서 찾은 줄' }), note ? h('span', { class: 'sec-note', text: note }) : null);
    if (!found.length) return h('section', { class: 'card ev-card' }, head(null), h('p', { class: 'ev-none', role: 'status', text: ev.note || '내 자료에서 관련 문서를 찾지 못함: 입력 문장만 사용' }),
      ev.failedCount ? h('p', { class: 'note mono-note', text: `원문 대조 실패 ${num(ev.failedCount)}건 (쓰지 않음)` }) : null);
    const byFile = new Map();
    for (const x of found) { if (!byFile.has(x.relPath)) byFile.set(x.relPath, { name: x.name || baseName(x.relPath), kind: x.kind, relPath: x.relPath, lines: [] }); byFile.get(x.relPath).lines.push(x); }
    const files = [...byFile.values()];
    const lineRow = (x) => h('li', {}, h('span', { class: 'ln', text: String(x.line) }), h('span', { class: 'tx' }, x.text, x.by === 'key-line' ? h('span', { class: 'chip chip-line tag', title: 'Agent가 연 파일에서 코드가 날짜·금액 줄을 더 읽었습니다', text: '코드가 추가로 읽은 줄' }) : null));
    const fileBlock = (d) => {
      const ls = d.lines.slice().sort((a, b) => a.line - b.line);
      const first = ls.slice(0, 5), rest = ls.slice(5);
      return h('article', { class: 'ev-file' },
        h('div', { class: 'ev-file-head' }, h('span', { class: 'chip chip-violet', text: d.kind || '문서' }), h('span', { class: 'ev-name', title: d.relPath, text: d.name }), h('span', { class: 'muted mono', text: ls.length + '줄' })),
        h('ol', { class: 'ev-lines' }, first.map(lineRow)),
        rest.length ? h('details', {}, h('summary', { text: `나머지 ${rest.length}줄 보기` }), h('ol', { class: 'ev-lines' }, rest.map(lineRow))) : null);
    };
    const facts = ev.facts || [], conflicts = ev.conflicts || [];
    const val = (v) => (typeof v === 'number' ? num(v) : String(v ?? '미상'));
    return h('section', { class: 'card ev-card' },
      head(`파일 ${files.length}개 · ${found.length}줄` + (ev.ms ? ` · 찾는 데 ${Math.round(ev.ms / 1000)}초` : '')),
      h('div', { class: 'ev-files' }, files.map(fileBlock)),
      h('p', { class: 'ev-check' }, `파일의 그 줄에 실제로 적혀 있는지 확인한 줄 ${num(found.length)}개` + (ev.failedCount ? ` · 확인되지 않아 뺀 줄 ${num(ev.failedCount)}개` : '')),
      h('h3', { class: 'ev-h' }, '자료에서 읽은 날짜·금액', h('span', { class: 'sec-note', text: '자료의 그 줄에 실제로 적혀 있는 값만 씁니다.' })),
      facts.length ? h('dl', { class: 'ev-facts' }, facts.map((f) => h('div', {}, h('dt', { text: f.label || f.field }), h('dd', {}, h('span', { class: 'fv', text: factValue(f) }), f.source ? myChip(f.source) : null))))
        : h('p', { class: 'empty', text: ev.note || '원문 대조를 통과한 사실이 없습니다. 입력 문장만 사용합니다.' }),
      conflicts.length ? h('div', { class: 'ev-conf', role: 'alert' }, h('strong', { text: '내 자료와 입력이 다름: 확인 필요' }),
        h('ul', {}, conflicts.map((c) => h('li', {}, h('span', { class: 'cf-l', text: c.label || c.field }),
          c.type === '자료 간 다름' ? `자료끼리 값이 다름: ${val(c.evidenceValue)} / ${val(c.otherValue)} ` : `입력 ${val(c.situationValue)} / 내 자료 ${val(c.evidenceValue)} `,
          c.source && c.source.line != null ? myChip(c.source) : null, c.otherSource && c.otherSource.line != null ? myChip(c.otherSource) : null)))) : null);
  }
  // what a chatbot does not show: how much was checked and how much was thrown away
  function verifyStrip(r) {
    const ev = r.evidence, d = r.discarded || {};
    const rowsOk = (r.rows || []).length, myOk = ev ? (ev.found || []).length : 0;
    const badQ = (d.quotes || 0) + (ev ? ev.failedCount || 0 : 0);
    const st = r.settlement;
    let reason = null;
    if (st && (st.withheld || st.amount == null)) reason = st.withheldReason || '식의 숫자 중 출처를 확인하지 못한 값이 있음';
    else if (!st && (r.editionSettlements || []).length) reason = (r.editionNotice || {}).datesUnknown ? '해지·취소 통보일 또는 예정일이 확인되지 않아 하나의 금액을 내지 않음' : '적용 판이 확인되지 않아 하나의 금액을 내지 않음';
    else if (!st && r.status === '검색 실패') reason = '검색이 끝나지 않아 금액을 내지 않음';
    else if (!st && r.status === '정보·근거 부족') reason = '필요한 값이나 근거 줄이 확인되지 않아 금액을 내지 않음';
    const cell = (label, n, sub, bad) => h('div', { class: 'vs' + (bad && n ? ' vs-bad' : '') }, h('span', { class: 'vs-n', text: num(n) }), h('span', { class: 'vs-l', text: label }), sub ? h('span', { class: 'vs-s', text: sub }) : null);
    return h('section', { class: 'verify-strip', 'aria-label': '검증 내역' },
      h('div', { class: 'vs-head' }, h('strong', { text: '원문 대조' })),
      cell('통과한 인용', rowsOk + myOk, ev ? `고시·법령 ${rowsOk}줄 · 내 자료 ${myOk}줄` : `고시·법령 ${rowsOk}줄`),
      cell('버린 인용', badQ, '원문 그 줄에 없어 제외', true),
      cell('버린 숫자', d.numbers || 0, '출처 줄에 없어 제외', true),
      ev ? cell('버린 사실', ev.dropped || 0, '자료의 그 줄에 값이 없음', true) : null,
      reason ? h('div', { class: 'vs-reason' }, h('strong', { text: '금액을 내지 않은 이유' }), reason) : null);
  }

  // ---------- agent panel ----------
  function agentCard(r) {
    const out = h('div', { style: 'margin-top:16px' });
    const checkBtn = h('button', { class: 'btn btn-primary', type: 'button', text: '함께 볼 조항 더 찾기' });
    const q = h('input', { class: 'text-in', type: 'text', id: 'askInput', placeholder: '후속 질문 (예: 사은품 값을 따로 청구한다는데요?)', 'aria-label': '후속 질문' });
    const askBtn = h('button', { class: 'btn', type: 'button', text: '추가로 묻기' });
    let busy = false;
    async function run(kind, question) {
      if (busy) return; busy = true; checkBtn.disabled = askBtn.disabled = true;
      const t0 = performance.now();
      const el = h('span', { class: 'mono', text: '0:00' });
      const running = h('div', { class: 'agent-run', role: 'status' }, 'AutoRAG Agent가 기준 원문을 더 읽고 있습니다. 경과 ', el, '. 몇 분 걸릴 수 있으며, 위 결과는 그대로 볼 수 있습니다.');
      const block = h('div', { class: 'agent-block' }, question ? h('div', { class: 'agent-q', text: '질문: ' + question }) : null, running);
      out.prepend(block);
      const tick = setInterval(() => { el.textContent = clock(performance.now() - t0); }, 500);
      const fail = (msg) => { running.replaceWith(h('div', { class: 'errbox', role: 'alert', text: msg })); };
      let got = false;
      try {
        await postSSE(kind === 'ask' ? '/api/agent/ask' : '/api/agent/check', { caseId: r.id, question }, {
          mode: (m) => setMode(m.mode), call: addCall,
          error: (e) => { got = true; fail(e.message || 'AutoRAG Agent 호출을 끝내지 못했습니다.'); },
          result: (a) => {
            got = true;
            const cards = a.cards || [];
            running.replaceWith(h('div', {},
              h('div', { class: 'sec-head', style: 'margin:0' }, h('h2', { style: 'font-size:15px', text: question ? '후속 질문 결과' : '교차 확인 결과' }), h('span', { class: 'sec-note', text: `${cards.length}건 · Agent 소요 ${msText(a.ms ?? performance.now() - t0)}` })),
              h('h3', { class: 'agent-h verified', text: `함께 확인할 조항 (원문 대조 통과) ${cards.length}건` }),
              cards.length ? h('div', { class: 'agent-cards' }, cards.map((c) => h('article', { class: 'agent-card' },
                h('div', {}, EDITION[c.edition] ? h('span', { class: 'chip chip-line', text: EDITION[c.edition] }) : null, ' ', h('span', { class: 'muted', text: gosiText(c.noticeNo, c.effectiveDate) })),
                h('div', { class: 'q', text: c.quote || '' }), srcChip(c.relPath, c.line), c.note ? h('div', { class: 'muted', text: c.note }) : null, hanjaNote(c.note))))
                : h('p', { class: 'empty', text: '원문 대조를 통과한 인용이 없습니다.' }),
              h('p', { class: 'agent-fail', text: `원문 대조 실패 ${a.failedCount || 0}건 (카드에 올리지 않음)` }),
              a.answer ? h('div', { class: 'agent-free' },
                h('h3', { class: 'agent-h', text: 'AutoRAG Agent 답변 (원문과 대조하지 않은 글)' }),
                h('p', { class: 'muted', style: 'font-size:12.5px', text: '아래 글의 인용과 숫자는 원문과 대조하지 않았습니다. 근거로 쓰기 전에 위 조항 카드의 파일과 줄에서 직접 확인해 주세요.' }),
                hanjaNote(a.answer), h('p', { class: 'agent-ans', text: a.answer })) : null));
          },
        }, 330000);
        if (!got) fail('AutoRAG Agent 응답이 중간에 끊겼습니다. 다시 시도해 주세요.');
      } catch (e) { fail(e.message && e.message !== 'Failed to fetch' ? e.message : '서버에 연결하지 못했습니다.'); }
      finally { clearInterval(tick); busy = false; checkBtn.disabled = askBtn.disabled = false; pollCalls(); }
    }
    checkBtn.addEventListener('click', () => run('check'));
    const ask = () => { const v = q.value.trim(); if (!v) { q.focus(); return; } q.value = ''; run('ask', v); };
    askBtn.addEventListener('click', ask);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') ask(); });
    return section(null, '더 찾아보기 (AutoRAG Agent)', '같은 표의 주석, 상위 법령, 직전판에서 함께 볼 줄을 찾습니다. 원문과 확인된 인용만 올립니다.',
      h('div', {}, checkBtn), h('div', { class: 'ask' }, q, askBtn), out);
  }

  // ---------- headline: the one place the outcome is read from on a recording ----------
  // Shows a single amount only when exactly one settlement applies; otherwise two columns or a calm "not computed" state.
  function headlineCard(r) {
    const st = r.settlement;
    const eds = (r.editionSettlements || []).filter((e) => e && e.settlement !== undefined);
    const disc = h('p', { class: 'hl-disc' }, h('strong', { text: r.disclaimer || DISCLAIMER }), ' · 숫자는 기준 원문에 적힌 값으로 계산했습니다.');
    const kicker = (text, tone) => h('div', { class: 'hl-kicker' + (tone ? ' ' + tone : '') }, text);
    const missing = (list) => (list || []).length ? h('div', { class: 'missing-row' }, h('strong', { text: '필요한 값' }), list.map((m) => h('span', { class: 'chip chip-missing', text: m }))) : null;
    if (r.status === '적용 대상 아님') return null; // the status banner already says it, no amount area
    if (eds.length) {
      const n = r.editionNotice || {};
      const col = (e) => {
        const s = e.settlement;
        const ok = s && !s.withheld && s.amount != null;
        return h('div', { class: 'hl-col' },
          h('div', { class: 'hl-col-head' }, h('span', { class: 'chip ' + (e.edition === 'current' ? 'chip-accent' : 'chip-line'), text: EDITION[e.edition] || e.edition }), h('span', { class: 'muted', text: gosiText(e.noticeNo, e.effectiveDate) })),
          h('div', { class: 'hl-label', text: (EDITION[e.edition] || '') + ' 행 적용 시 ' + amountLabelOf(s) }),
          ok ? h('div', { class: 'hl-amt hl-amt-2', text: won(s.amount) }) : h('div', { class: 'hl-held' }, h('strong', { text: '금액을 내지 않음' }), (s && s.withheldReason) || '이 판의 행으로 계산할 값이 확인되지 않았습니다.'),
          ok && s.vendorOffer != null ? h('div', { class: 'hl-sub' }, `${vendorLabelOf(s)} ${won(s.vendorOffer)}` + (s.difference != null ? ` · ${diffLabelOf(s)} ${won(s.difference)}` : '')) : null);
      };
      return h('section', { class: 'card headline hl-two', 'aria-label': '결과 요약' },
        kicker((n.datesUnknown ? '날짜 확인 전' : '적용 판 확인 전') + ' · 두 판의 금액을 나란히 표시하고 하나로 정하지 않음', 'warn'),
        h('div', { class: 'hl-cols' }, eds.map(col)),
        h('p', { class: 'hl-note', text: '어느 판을 적용할지는 이 도구가 정하지 않습니다. 계약일과 통보일(또는 예정일)을 확인해 주세요.' }), disc);
    }
    if ((r.scenarios || []).length) {
      return h('section', { class: 'card headline hl-two', 'aria-label': '결과 요약' },
        kicker('조건에 따라 달라짐 · 하나의 금액을 내지 않음', 'warn'),
        h('div', { class: 'hl-cols' }, r.scenarios.map((s) => { const x = s.settlement; const ok = x && !x.withheld && x.amount != null;
          return h('div', { class: 'hl-col' }, h('div', { class: 'hl-col-head' }, h('strong', { text: s.label || '경우' })), s.condition ? h('div', { class: 'hl-label', text: s.condition }) : null,
            ok ? h('div', { class: 'hl-amt hl-amt-2', text: won(x.amount) }) : h('div', { class: 'hl-held' }, h('strong', { text: '금액을 내지 않음' }), (x && x.withheldReason) || '')); })),
        disc);
    }
    if (st && !st.withheld && st.amount != null) {
      return h('section', { class: 'card headline', 'aria-label': '결과 요약' },
        h('div', { class: 'hl-main' },
          h('div', { class: 'hl-label', text: amountLabelOf(st) }),
          h('div', { class: 'hl-amt', text: won(st.amount) }),
          st.formulaText ? h('div', { class: 'hl-formula mono', text: st.formulaText }) : null),
        h('dl', { class: 'hl-side' },
          h('div', {}, h('dt', { text: vendorLabelOf(st) }), h('dd', { text: won(st.vendorOffer) || '미상' })),
          h('div', {}, h('dt', { text: diffLabelOf(st) }), h('dd', { class: 'hl-diff', text: won(st.difference) || '–' }))),
        disc);
    }
    // withheld or no settlement: say why and what to confirm, never an empty area
    const why = (st && st.withheldReason) || (r.status === '검색 실패' ? '기준 행 검색이 끝나지 않아 금액을 내지 않았습니다. 근거가 없다는 뜻이 아닙니다.'
      : r.status === '정보·근거 부족' ? '필요한 사실이나 근거 줄이 확인되지 않아 금액을 내지 않았습니다.' : '식의 숫자 중 출처를 확인하지 못한 값이 있어 금액을 내지 않았습니다.');
    return h('section', { class: 'card headline hl-held-card', 'aria-label': '결과 요약' },
      kicker('금액을 내지 않았습니다', 'mute'),
      h('p', { class: 'hl-why', text: why }), missing(st && st.missingInputs),
      h('p', { class: 'hl-note', text: r.status === '검색 실패' ? '잠시 뒤 같은 질문으로 다시 실행해 주세요.' : '아래 「확인할 것」을 질문에 적어 다시 확인하면 같은 식으로 다시 계산합니다.' }),
      h('p', { class: 'hl-disc' }, h('strong', { text: r.disclaimer || DISCLAIMER })));
  }

  function render(r) {
    const root = $('result'); const y = window.scrollY; root.textContent = '';
    const info = r.indexInfo || {};
    const group = (title, sub) => h('h2', { class: 'grp' }, title, sub ? h('span', { class: 'grp-sub', text: sub }) : null);
    // a collapsed block for secondary material (one click away, nothing removed)
    const fold = (title, line, ...body) => { const b = body.filter(Boolean); return b.length ? h('details', { class: 'fold card' }, h('summary', {}, h('span', { class: 'f-t', text: title }), line ? h('span', { class: 'f-l', text: line }) : null), ...b) : null; };
    const d = r.discarded || {}, ev = r.evidence;
    const okQ = (r.rows || []).length + (ev ? (ev.found || []).length : 0), badQ = (d.quotes || 0) + (ev ? ev.failedCount || 0 : 0);
    const showStatus = r.status !== '적용 가능' || (Array.isArray(r.toConfirm) && r.toConfirm.filter(Boolean).length);
    const okStatus = !showStatus && r.statusReason ? h('p', { class: 'why-line' }, h('strong', { text: '적용한 기준: ' }), r.statusReason, hanjaNote(r.statusReason)) : null;
    const notApplicable = r.status === '적용 대상 아님';
    const parts = [
      r.partial ? h('div', { class: 'partial-note', role: 'status' }, h('span', { class: 'chip chip-warn', text: '작성 중' }), '금액 계산까지 끝났습니다. 업체에 보낼 메시지와 법령 점검은 아직 쓰는 중입니다.') : null,
      r.streamError ? h('div', { class: 'errbox', role: 'alert', text: r.streamError + ' 아래는 끊기기 전까지 받은 결과입니다.' }) : null,
      // (a) the answer
      editionBanner(r), headlineCard(r), showStatus ? statusBanner(r) : null, okStatus,
      structuredCard(r),
      // (b) where it comes from
      notApplicable && !(r.rows || []).length ? null : group('근거', '기준 원문과 내 자료의 해당 줄'),
      (r.rows || []).length || !notApplicable ? rowsCard(r) : null, evidenceCard(r), sideBySideCard(r),
      // (c) how the number was made
      notApplicable ? null : calcCard(r),
      // (d) what to do next
      group('다음에 할 일'), messageCard(r), checklistCard(r),
      // (e) secondary, collapsed
      group('더 보기', '필요할 때 펼쳐 보세요'),
      fold('원문 대조 결과', `인용 ${num(okQ)}건 원문 확인` + (badQ ? `, ${num(badQ)}건 제외` : '') + ((d.numbers || 0) ? `, 숫자 ${num(d.numbers)}건 제외` : ''), verifyStrip(r),
        d && (d.quotes || d.numbers) ? h('p', { class: 'discard note', text: `원문에 없어 뺀 것: 인용 ${d.quotes || 0}건, 숫자 ${d.numbers || 0}건. ` + (d.notes || []).join(' ') }) : null),
      r.partial ? lawCard(r) : fold('관련 법령 점검', (r.lawChecks || []).length ? `${r.lawChecks.length}가지 확인 · 조건 충족 ${(r.lawChecks || []).filter((c) => c.result === '적용 조건 충족').length}건` : null, lawCard(r)),
      r.partial || r.streamError ? null : fold('더 찾아보기 (AutoRAG Agent)', '같은 표의 주석, 상위 법령, 직전판에서 함께 볼 줄', agentCard(r)),
      h('p', { class: 'note', style: 'margin:0 4px' }, `기준: 고시 ${info.noticeNo || '제2025-14호'}, 시행 ${info.effectiveDate || '2025-12-18'}` + (info.collectedAt ? `, 원문 수집 ${info.collectedAt}` : '') + '. ',
        h('strong', { text: r.disclaimer || DISCLAIMER }), '. 개별 약정과 사실관계에 따라 달라질 수 있습니다.'),
    ];
    for (const p of parts) if (p) root.append(p);
    window.scrollTo(0, y);
  }

  // ---------- run ----------
  let running = false;
  async function runCase() {
    if (running) return;
    const situation = $('situation').value.trim();
    const note = $('runNote');
    if (!situation) { note.className = 'run-note err'; note.textContent = '상황을 한 줄 이상 적어 주세요.'; $('situation').focus(); return; }
    const useMyData = $('useMyData').checked && !$('useMyData').disabled;
    running = true; $('runBtn').disabled = true; $('runBtn').textContent = '확인하는 중';
    note.className = 'run-note'; note.textContent = '';
    buildSteps(useMyData); startTicker();
    buddy(useMyData ? 'receipt' : 'think', useMyData ? '내 자료 폴더를 열어 볼게요' : '상황을 정리해 볼게요', { tag: useMyData ? 'AutoRAG Agent' : 'Qwen API', busy: true });
    myLiveText = '';
    if (useMyData) { onStep({ step: 'mydata', state: 'start' }); onMyData(null); startAgentPending('내 자료 탐색'); }
    const root = $('result'); root.textContent = '';
    // user-facing progress card: plain step text from real step events + elapsed seconds
    root.append(h('div', { class: 'card progress-card', id: 'userProgress', role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'up-row' }, h('span', { id: 'upText', class: 'up-text', text: '시작하는 중' }), h('span', { id: 'upTag', class: 'chip', hidden: true }), h('span', { id: 'upTime', class: 'up-time mono', text: '0초' })),
      h('div', { class: 'up-sub' }, h('span', { id: 'upCount' }), ' · ', useMyData ? '내 자료를 찾는 단계는 보통 1~3분 걸립니다.' : '보통 수십 초 걸립니다.', ' ',
        h('button', { class: 'linkish dev-toggle', type: 'button', 'aria-controls': 'devPanel', 'aria-expanded': String(devOpen()), text: devOpen() ? '단계 자세히 닫기' : '단계 자세히 보기' }))));
    bindDevToggles(); userProgress();
    let finished = false, shown = false, last = null;
    const show = (r) => { last = r; render(r); window.__lastResult = r; if (!shown && window.matchMedia('(max-width: 1100px)').matches) $('result').scrollIntoView({ block: 'start' }); shown = true; };
    const fail = (msg) => {
      finished = true; stopTicker(performance.now() - runStart);
      for (const [k] of [...stepStart]) onStep({ step: k, state: 'error' });
      endAgentPending();
      // keep what already arrived: the partial result stays on screen with the error beside it
      if (last) render({ ...last, partial: false, streamError: msg, messageNote: last.message ? last.messageNote : '연결이 끊겨 메시지를 받지 못했습니다.' });
      else { root.textContent = ''; root.append(h('div', { class: 'errbox', role: 'alert' }, h('div', { text: msg }), h('div', { class: 'err-help', text: '확인할 것: 서버가 켜져 있는지, 네트워크가 연결되어 있는지 확인한 뒤 같은 질문으로 다시 실행해 주세요. 금액은 계산되지 않았습니다.' })));
        if (window.matchMedia('(max-width: 1100px)').matches) root.scrollIntoView({ block: 'start' }); }
      note.className = 'run-note err'; note.textContent = '끝내지 못했습니다.'; buddy('question', '중간에 끊겼어요. 서버 연결을 확인하고 다시 확인해 주세요.'); $('liveStep').textContent = '중단됨'; $('liveBox').classList.remove('done'); // keep the feed visible after a failure
    };
    try {
      await postSSE('/api/case', { situation, useMyData }, {
        mode: (m) => setMode(m.mode), mydata: onMyData,
        step: (s) => { onStep(s); buddyStep(s); const lb = (stepEls.get(s.step) || {}).li; const name = lb ? lb.querySelector('.lb').textContent : s.label || s.step;
          feed('단계', name + (s.state === 'start' ? ' 시작' : s.state === 'error' ? ' 오류' : ' 완료' + (s.ms != null ? ' ' + msText(s.ms) : '')), s.state === 'error' ? 'err' : ''); },
        call: (c) => { if (c && !seen.has(c.seq)) feed('호출', ((KIND[c.kind] || [c.kind || '호출'])[0]) + ' · ' + purposeText(c.purpose) + (c.ok ? '' : ' (실패)'), (KIND[c.kind] || [])[1] || ''); addCall(c); },
        error: (e) => fail(e.message || '분석을 끝내지 못했습니다.'),
        partial: (r) => { if (finished) return; feed('결과', '금액 계산까지 도착', 'ok'); note.textContent = `금액 계산 완료(${Math.floor((performance.now() - runStart) / 1000)}초). 메시지를 쓰는 중입니다.`; show({ ...r, partial: true }); },
        result: (r) => { finished = true; buddyDone(r); stopTicker(r.ms ?? performance.now() - runStart); note.textContent = `확인 끝 (${Math.round((r.ms ?? performance.now() - runStart) / 1000)}초)`; show({ ...r, partial: false }); },
      }, 240000);
      if (!finished) fail('서버 응답이 중간에 끊겼습니다. 네트워크를 확인하고 다시 실행해 주세요.');
    } catch (e) { fail(e.message && e.message !== 'Failed to fetch' ? e.message : '서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인해 주세요.'); }
    finally { stopTicker(); running = false; $('runBtn').disabled = false; $('runBtn').textContent = '기준 확인하기'; endAgentPending(); pollCalls(); }
  }

  // ---------- init ----------
  const FALLBACK_EXAMPLES = [{ id: 'gym', label: '헬스장 해지', group: 'long', useMyData: false, situation: '헬스장 1년권을 2026년 10월 10일에 120만 원에 현장 결제했고(이용 기간 2026-10-10~2027-10-09, 365일) 61일 이용 후 2026년 12월 10일에 해지를 통보했습니다. 업체는 할인가 계약이라 정가로 빼고 위약금 20%를 떼면 56만 원이라고 합니다.' }];
  function buildExamples(list) {
    const box = $('examples'); box.textContent = '';
    const group = (title, items) => {
      if (!items.length) return;
      const row = h('div', { class: 'ex-row' }, h('span', { class: 'ex-title', text: title }));
      items.forEach((ex) => {
        const b = h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false', text: ex.label });
        b.addEventListener('click', () => {
          $('situation').value = ex.situation;
          const t = $('useMyData'); if (!t.disabled && typeof ex.useMyData === 'boolean') { t.checked = ex.useMyData; syncToggle(); }
          box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
          $('situation').focus();
        });
        row.append(b);
      });
      box.append(row);
    };
    group('예시 · 짧게 물어보기', list.filter((e) => e.group === 'short'));
    group('예시 · 자세히 적은 글', list.filter((e) => e.group !== 'short'));
  }
  function syncToggle() {
    const on = $('useMyData').checked && !$('useMyData').disabled;
    $('toggleNote').textContent = on ? '계약서·영수증·문자에서 날짜와 금액을 찾아 씁니다.' : '질문에 적은 날짜와 금액만 씁니다.';
    buildSteps(on);
  }
  const INDEX_TEXT = { preparing: ['폴더 읽을 준비 중', 'chip-warn'], ready: ['준비됨', 'chip-ok'], error: ['폴더를 읽지 못함', 'chip-err'], off: ['연습 모드: 내 자료 찾기 꺼짐', 'chip-missing'] };
  async function loadMyData(tries = 0) {
    let j = null;
    try { j = await (await fetch('/api/mydata')).json(); } catch { /* shown below */ }
    const chip = $('folderChip'), list = $('folderList'), ix = $('indexState'), t = $('useMyData');
    if (!j || !j.connected) {
      chip.textContent = '연결된 폴더 없음'; ix.hidden = true; list.textContent = '';
      t.checked = false; t.disabled = true; syncToggle(); return;
    }
    chip.textContent = ''; chip.append('연결된 폴더: ', h('strong', { text: '파일 ' + num(j.fileCount) + '개' })); chip.title = j.pathLabel || '';
    list.textContent = '';
    (j.folders || []).forEach((g) => list.append(h('div', { class: 'fl-group' }, h('div', { class: 'fl-folder', text: g.folder + ' (' + g.files.length + ')' }),
      h('ul', {}, g.files.map((x) => h('li', {}, h('span', { class: 'fl-name', text: x.name }), x.kind ? h('span', { class: 'muted', text: x.kind }) : null))))));
    list.append(h('p', { class: 'note', text: (j.pathLabel ? j.pathLabel + ' · ' : '') + '파일 이름만 보여 줍니다. 내용은 확인할 때 필요한 파일만 엽니다.' }));
    const st = (j.index || {}).state || 'off';
    const [txt, cls] = INDEX_TEXT[st] || INDEX_TEXT.off;
    ix.hidden = false; ix.className = 'chip ' + cls; ix.textContent = txt; ix.title = (j.index || {}).error || '';
    if (st === 'off') { t.checked = false; t.disabled = true; syncToggle(); }
    if (st === 'preparing' && tries < 120) setTimeout(() => loadMyData(tries + 1), 1500);
  }
  // ---------- developer panel ("작동 내역"): collapsed by default, remembered per viewer ----------
  const DEV_KEY = '3r.devPanel';
  const devOpen = () => document.body.classList.contains('dev-open');
  function setDev(open) {
    document.body.classList.toggle('dev-open', open); $('devPanel').hidden = !open;
    if (open) setCalls(true); // the step details live in the side panel; on mobile open it as well
    document.querySelectorAll('.dev-toggle').forEach((b) => { b.setAttribute('aria-expanded', String(open)); b.textContent = open ? '단계 자세히 닫기' : '단계 자세히 보기'; });
    try { localStorage.setItem(DEV_KEY, open ? '1' : '0'); } catch { /* storage blocked: state just is not remembered */ }
  }
  function bindDevToggles() { document.querySelectorAll('.dev-toggle:not([data-bound])').forEach((b) => { b.dataset.bound = '1'; b.addEventListener('click', () => { setDev(!devOpen()); if (devOpen() && window.matchMedia('(max-width: 1100px)').matches) $('sidePanel').scrollIntoView({ block: 'start' }); }); }); }
  // mobile only: the call log sits behind a toggle (always visible on desktop)
  function setCalls(open) { $('sidePanel').classList.toggle('calls-open', open); const b = $('callsToggle'); b.setAttribute('aria-expanded', String(open)); b.textContent = open ? '실시간 호출 기록 닫기' : '실시간 호출 기록 보기'; }

  // ---------- buddy: the detective from the demo page (PR #1) acts out the current step ----------
  const POSES = ['idle', 'wave', 'think', 'question', 'receipt', 'search', 'compare', 'calc', 'write', 'read', 'check', 'wink'];
  const POSE_ALT = { idle: '기다리는', wave: '손을 흔드는', think: '생각하는', question: '고개를 갸웃하는', receipt: '영수증을 살펴보는', search: '돋보기로 찾는', compare: '두 문서를 비교하는', calc: '계산기를 두드리는', write: '메시지를 쓰는', read: '문서를 읽는', check: '확인 표시를 하는', wink: '윙크하는' };
  for (const p of POSES) { const im = new Image(); im.src = `char/${p}.png`; } // preload: no blank frame on a swap
  const STEP_BUDDY = {
    mydata: ['receipt', '내 자료에서 계약서·영수증·문자를 찾는 중', 'AutoRAG Agent'], structure: ['think', '상황을 정리하는 중', 'Qwen API'],
    retrieve: ['search', '공정위 기준표에서 내 경우의 줄을 찾는 중', 'AutoRAG 검색'], edition: ['compare', '날짜로 어느 판의 기준이 맞는지 보는 중', null],
    lawcheck: ['read', '관련 법령을 확인하는 중', null], judge: ['think', '어느 줄이 내 경우인지 읽는 중', 'Qwen API'],
    verify: ['check', '인용과 숫자가 원문과 같은지 대조하는 중', null], settle: ['calc', '금액을 계산하는 중', null],
    message: ['write', '업체에 보낼 메시지를 쓰는 중', 'Qwen API'], report: ['check', '결과를 정리하는 중', null],
  };
  let buddyPose = 'wave';
  function buddy(pose, text, { tag = null, busy = false } = {}) {
    const img = $('buddyImg'), bub = document.querySelector('.buddy-bubble'); if (!img) return;
    if (pose !== buddyPose) { buddyPose = pose; img.src = `char/${pose}.png`; img.classList.remove('swap'); void img.offsetWidth; img.classList.add('swap'); }
    img.alt = `3R 탐정 도우미가 ${POSE_ALT[pose] || ''} 모습`;
    const t = $('buddyText');
    if (t.textContent !== text) { t.textContent = text; bub.classList.remove('swap'); void bub.offsetWidth; bub.classList.add('swap'); }
    t.classList.toggle('dots3', busy);
    const tg = $('buddyTag'); tg.hidden = !tag; if (tag) { tg.textContent = tag; tg.className = 'chip ' + (/Agent/.test(tag) ? 'chip-violet' : /Qwen/.test(tag) ? 'chip-accent' : 'chip-teal'); }
    document.querySelector('.buddy').classList.toggle('busy', busy);
  }
  function buddyStep(s) {
    if (s.state === 'error') return buddy('question', '이 단계에서 문제가 생겼어요. 아래 안내를 확인해 주세요.');
    const k = [...stepStart.keys()].pop(); const b = k && STEP_BUDDY[k];
    if (b) buddy(b[0], b[1], { tag: b[2], busy: true });
  }
  // final bubble: label + amount, both editions, or what to confirm
  function buddyDone(r) {
    const st = r && r.settlement;
    if (!r) return;
    if (r.status === '적용 대상 아님') return buddy('question', '이 건은 소비자분쟁해결기준의 적용 대상이 아니에요. 상대방이 사업자인지 확인해 보세요.');
    if (r.status === '검색 실패') return buddy('question', '기준표 검색이 끝나지 않았어요. 근거가 없다는 뜻은 아니니 잠시 뒤 다시 확인해 주세요.');
    const eds = (r.editionSettlements || []).filter((e) => e && e.settlement && !e.settlement.withheld && e.settlement.amount != null);
    if (eds.length) return buddy('compare', '적용 판 확인 필요: ' + eds.map((e) => `${EDITION[e.edition] || e.edition} ${won(e.settlement.amount)}`).join(' / ') + '. 계약일과 통보일을 확인해 주세요.');
    if (!st || st.withheld || st.amount == null) {
      const miss = (st && st.missingInputs || []).join(', ');
      return buddy('question', '금액은 내지 않았어요. ' + (miss ? `${miss}을(를) 확인해 주세요.` : (st && st.withheldReason) || '확인할 것을 아래에 적어 두었어요.'));
    }
    const d = st.difference;
    return buddy('wink', `${amountLabelOf(st)} ${won(st.amount)}이에요.` + (d != null && d > 0 ? ` ${vendorLabelOf(st)}과 ${won(d)} 차이가 나요.` : ''));
  }
  async function init() {
    let saved = false; try { saved = localStorage.getItem(DEV_KEY) === '1'; } catch { /* ignore */ }
    bindDevToggles(); setDev(saved);
    $('callsToggle').addEventListener('click', () => setCalls(!$('sidePanel').classList.contains('calls-open')));
    $('useMyData').addEventListener('change', syncToggle); syncToggle();
    $('runBtn').addEventListener('click', runCase);
    $('situation').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) runCase(); });
    await loadMyData();
    try { const j = await (await fetch('/api/examples')).json(); buildExamples(j.examples || FALLBACK_EXAMPLES); } catch { buildExamples(FALLBACK_EXAMPLES); }
    try { const j = await (await fetch('/api/health')).json(); setMode(j.mode); } catch { /* badge stays hidden */ }
    pollCalls(); setInterval(pollCalls, 5000);
  }
  init();
})();
