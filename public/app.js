// 환불방패 front end. No framework, no build step. All server data is placed with textContent.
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
  const srcChip = (relPath, line) => h('span', { class: 'src', title: '원문 파일과 줄 번호' }, String(relPath || ''), h('span', { class: 'ln-no', text: ':' + line }));
  const gosiText = (noticeNo, effectiveDate) => [noticeNo, effectiveDate ? '시행 ' + effectiveDate : null].filter(Boolean).join(' · ');

  // Display guard for model-written text: flag CJK ideographs, never alter the text.
  const HANJA = /[\u4E00-\u9FFF]/;
  const hanjaNote = (...texts) => (texts.some((t) => t && HANJA.test(String(t))) ? h('span', { class: 'hanja-note', role: 'note', text: '모델 출력에 한글 외 문자가 섞여 있어 그대로 보내기 전에 확인이 필요합니다' }) : null);
  const isPenalty = (st) => !!st && st.amountLabel === '기준 위약금';
  const amountLabelOf = (st) => (isPenalty(st) ? '기준 위약금(공정위 고시 기준)' : '기준 환급액(공정위 고시 기준)');
  const pending = (text) => h('p', { class: 'pending', role: 'status' }, h('span', { class: 'chip chip-warn', text: '작성 중' }), text);

  // ---------- steps ----------
  const STEPS = [
    ['structure', '상황 구조화', 'Qwen', 'accent'],
    ['retrieve', '기준 행 검색', 'AutoRAG 검색', 'teal'],
    ['edition', '적용 판 확인', '코드', ''],
    ['lawcheck', '법령 점검', '코드 + AutoRAG 검색', 'teal'],
    ['judge', '행 판별·숫자 추출', 'Qwen', 'accent'],
    ['verify', '원문 대조', '코드', ''],
    ['settle', '정산', '코드', ''],
    ['message', '메시지 작성', 'Qwen', 'accent'],
    ['report', '결과 저장', 'AutoRAG 저장', 'teal'],
  ];
  const stepEls = new Map();
  let stepStart = new Map();
  let runStart = 0, ticker = null;
  function buildSteps() {
    const ol = $('steps'); ol.textContent = ''; stepEls.clear(); stepStart = new Map();
    STEPS.forEach(([key, label, who, tone], i) => {
      const st = h('span', { class: 'st', text: '대기' });
      const li = h('li', { 'data-state': 'idle' }, h('span', { class: 'no', text: String(i + 1) }), h('span', { class: 'lb', text: label }),
        h('span', { class: 'chip' + (tone ? ' chip-' + tone : ''), text: who }), st);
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
    e.li.dataset.state = s.state;
    if (s.state === 'start') { stepStart.set(s.step, performance.now()); e.st.textContent = '진행 중'; }
    else { stepStart.delete(s.step); e.st.textContent = s.state === 'error' ? '오류' : msText(s.ms) || '완료'; }
    if (s.summary) { let sm = e.li.querySelector('.sum'); if (!sm) { sm = h('span', { class: 'sum' }); e.li.append(sm); } sm.textContent = s.summary; sm.title = s.summary; }
  }
  function startTicker() {
    runStart = performance.now(); stopTicker();
    ticker = setInterval(() => {
      const now = performance.now();
      for (const [k, t] of stepStart) stepEls.get(k).st.textContent = msText(now - t);
      $('totalMs').textContent = '경과 ' + ((now - runStart) / 1000).toFixed(1) + 's';
    }, 100);
  }
  function stopTicker(finalMs) {
    if (ticker) clearInterval(ticker); ticker = null;
    if (finalMs != null) $('totalMs').textContent = '전체 ' + (finalMs / 1000).toFixed(1) + 's';
  }

  // ---------- call log ----------
  const KIND = { qwen: ['Qwen API', 'accent'], 'autorag-lite': ['AutoRAG 검색', 'teal'], 'autorag-agent': ['AutoRAG Agent', 'violet'], 'autorag-report': ['AutoRAG 저장', ''] };
  const seen = new Set();
  const counts = {};
  let lastSeq = 0;
  function addCall(c) {
    if (!c || seen.has(c.seq)) return;
    seen.add(c.seq); lastSeq = Math.max(lastSeq, c.seq || 0);
    const [label, tone] = KIND[c.kind] || [c.kind || '호출', ''];
    counts[label] = (counts[label] || 0) + 1;
    const u = c.usage || {};
    const total = u.total_tokens ?? (u.prompt_tokens != null ? (u.prompt_tokens || 0) + (u.completion_tokens || 0) : null);
    const meta = [msText(c.ms) || null, total != null ? `토큰 ${num(total)}` + (u.prompt_tokens != null ? ` (입력 ${num(u.prompt_tokens)} · 출력 ${num(u.completion_tokens || 0)})` : '') : null,
      c.at ? new Date(c.at).toLocaleTimeString('en-GB') : null].filter(Boolean).join(' · ');
    const li = h('li', {},
      h('div', { class: 'call-top' }, h('span', { class: 'seq', text: '#' + c.seq }), h('span', { class: 'chip' + (tone ? ' chip-' + tone : ''), text: label }),
        c.model ? h('span', { class: 'call-model', text: c.model }) : null,
        c.meta && c.meta.mock ? h('span', { class: 'chip chip-missing', text: '모의' }) : null,
        h('span', { class: 'res chip ' + (c.ok ? 'chip-ok' : 'chip-err'), text: c.ok ? '성공' : '실패' })),
      h('div', { class: 'call-purpose', text: c.purpose || '(용도 미기재)' }),
      meta ? h('div', { class: 'call-meta', text: meta }) : null,
      !c.ok && c.error ? h('div', { class: 'call-err', text: String(c.error).slice(0, 200) }) : null);
    $('calls').prepend(li);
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
    if (mode === 'mock') { b.className = 'chip chip-warn'; b.textContent = '모의 데이터 재생 중(실제 호출 아님)'; }
    else { b.className = 'chip chip-ok'; b.textContent = '실제 호출'; }
  }

  // ---------- result rendering ----------
  function section(n, title, note, ...body) {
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
      : r.status === '적용 대상 아님' ? '금액을 내지 않습니다.' : null;
    const tc = Array.isArray(r.toConfirm) ? r.toConfirm.filter(Boolean) : [];
    return h('div', { class: 'banner ' + cls, role: 'status' },
      h('div', { class: 'b-title' }, h('span', { class: 'muted', text: '판정' }), r.status || '상태 없음'),
      r.statusReason ? h('div', { class: 'b-body' }, r.statusReason, hanjaNote(r.statusReason)) : null, extra ? h('div', { class: 'b-body', text: extra }) : null,
      tc.length ? h('div', { class: 'b-confirm' }, h('strong', { text: '확인할 것' }),
        h('ul', {}, tc.map((x) => h('li', { text: typeof x === 'string' ? x : x.text || x.item || JSON.stringify(x) }))), hanjaNote(...tc.map((x) => (typeof x === 'string' ? x : '')))) : null);
  }
  function editionBanner(r) {
    const n = r.editionNotice; if (!n || !n.needsCheck) return null;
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
      ['업종 후보', (s.industryCandidates || []).join(', ') || null, true], ['결제 방식', s.paymentMethod], ['결제액', won(s.amountPaid)], ['업체 제시액', won(s.vendorOffer)],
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
    return section(null, '구조화 카드', '상황문에서 뽑은 값 (Qwen). 문장에 없는 값은 추측하지 않습니다.',
      h('dl', { class: 'kv' }, known),
      missing.size ? h('div', { class: 'missing-row' }, h('strong', { text: '미상' }), [...missing].map((m) => h('span', { class: 'chip chip-missing', text: m }))) : null);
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
    return section('①', '기준 대조표', '원문 행 그대로. 파일의 그 줄에서 확인된 인용만 표시합니다.', ...body, dis);
  }
  function sourceCell(src) {
    if (!src) return h('span', { class: 'chip chip-err', text: '출처 없음' });
    if (src.type === 'user') return h('span', { class: 'src src-user', text: '사용자 입력' });
    if (src.type === 'line') return srcChip(src.relPath, src.line);
    return h('span', { class: 'src src-derived', text: '계산: ' + (src.from || '') });
  }
  function settlementBody(st, { prefix = '', compact = false } = {}) {
    const label = prefix + amountLabelOf(st);
    const pen = isPenalty(st);
    const vendorLabel = pen ? '업체 청구액' : '업체 제시액';
    if (!st) return [h('div', { class: 'withheld' }, h('strong', { text: '금액을 내지 않았습니다' }))];
    const out = [];
    if (st.frame) out.push(h('div', { class: 'frame' }, '정산 틀: ', h('strong', { text: st.frame })));
    if (st.formulaText) out.push(h('div', { class: 'formula', text: st.formulaText }));
    if ((st.inputs || []).length) out.push(h('table', { class: 'inputs' },
      h('thead', {}, h('tr', {}, h('th', { text: '식에 쓴 값' }), h('th', { class: 'val', text: '값' }), h('th', { text: '출처' }))),
      h('tbody', {}, st.inputs.map((i) => h('tr', {}, h('td', { text: i.name }), h('td', { class: 'val', text: num(i.value) }), h('td', {}, sourceCell(i.source)))))));
    if (st.withheld || st.amount == null) {
      out.push(h('div', { class: 'withheld', style: 'margin-top:12px' }, h('strong', { text: '금액을 내지 않았습니다' }), st.withheldReason || '식의 숫자 중 출처를 확인하지 못한 값이 있습니다.'));
    } else if (compact) {
      out.push(h('div', { class: 'total' }, h('div', { class: 't-l', text: label }), h('div', { class: 't-v', text: won(st.amount) })));
    } else {
      out.push(h('div', { class: 'totals' },
        h('div', { class: 'total main' }, h('div', { class: 't-l', text: label }), h('div', { class: 't-v', text: won(st.amount) })),
        h('div', { class: 'total' }, h('div', { class: 't-l', text: vendorLabel }), h('div', { class: 't-v', text: won(st.vendorOffer) || '미상' }), h('div', { class: 't-s', text: '사용자 입력' })),
        h('div', { class: 'total' }, h('div', { class: 't-l', text: pen ? '차이 (업체 청구액 − 기준 위약금)' : '차이 (기준 환급액 − 업체 제시액)' }), h('div', { class: 't-v', text: won(st.difference) || '–' }))));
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
    if (n.needsCheck && (r.editionSettlements || []).length) {
      body = [h('div', { class: 'cols2' }, r.editionSettlements.map((e) => h('div', { class: 'col' },
        h('div', { class: 'col-head' }, h('span', { class: 'chip ' + (e.edition === 'current' ? 'chip-accent' : 'chip-line'), text: EDITION[e.edition] || e.edition }), gosiText(e.noticeNo, e.effectiveDate)),
        e.row ? h('div', { style: 'margin-bottom:8px' }, srcChip(e.row.relPath, e.row.line)) : null,
        ...settlementBody(e.settlement, { prefix: `${EDITION[e.edition] || ''} 행을 적용한 `, compact: true })))),
      h('p', { class: 'note', text: '적용 판이 확인되기 전에는 하나의 금액을 제시하지 않습니다. 두 값 모두 각 판의 원문 행에 적힌 숫자로 계산했습니다.' })];
    } else if ((r.scenarios || []).length) {
      body = [];
      if (r.settlement && r.settlement.withheld) body.push(h('div', { class: 'withheld', style: 'margin-bottom:12px' }, h('strong', { text: '확인 필요: 조건에 따라 달라집니다' }), r.settlement.withheldReason || ''));
      body.push(h('div', { class: 'cols2' }, r.scenarios.map((s) => h('div', { class: 'col' },
        h('div', { class: 'col-head' }, s.label), s.condition ? h('p', { class: 'note', style: 'margin:0 0 8px', text: s.condition }) : null,
        ...settlementBody(s.settlement, { compact: true })))));
    } else if (r.settlement) body = settlementBody(r.settlement);
    else body = [h('div', { class: 'withheld' }, h('strong', { text: '금액을 내지 않았습니다' }), r.statusReason || '')];
    return section('②', '계산 내역', '계산은 코드가 합니다. 숫자마다 출처가 붙습니다.', ...body);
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
    return section(null, '구간표 나란히 보기', sb.previous ? '같은 업종 표의 현행판과 직전판' : '이 업종 표는 한 판만 있습니다',
      h('div', { class: sb.previous ? 'cols2' : null }, cols),
      sb.nextBoundary ? h('div', { class: 'boundary' }, sb.nextBoundary.text || `${sb.nextBoundary.date}부터 다음 행이 대응합니다.`,
        sb.nextBoundary.daysFromNow != null && !/일 뒤/.test(sb.nextBoundary.text || '') ? ` (오늘부터 ${sb.nextBoundary.daysFromNow}일 뒤)` : '') : null);
  }
  function lawCard(r) {
    const list = r.lawChecks || [];
    if (r.partial) return section('③', '법령 점검표', null, pending('여섯 항목의 조문을 점검하고 있습니다. 위 금액 계산은 끝났고, 이 표는 점검이 끝나면 채워집니다.'));
    if (!list.length) return null;
    const tone = { '적용 조건 충족': 'chip-ok', '해당 없음': '', '정보 부족': 'chip-warn' };
    return section('③', '법령 점검표', '여섯 항목을 빠짐없이 점검합니다. 조건 충족은 적용 단정이 아니라 확인할 조문 표시입니다.',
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
    if (r.partial) return section('④', '업체에 보낼 메시지', null, pending('메시지를 작성하고 있습니다. 원문 대조를 통과한 근거와 위 계산 값만 넣습니다.'));
    if (!r.message) return section('④', '업체에 보낼 메시지', null, h('p', { class: 'empty', text: r.messageNote || '금액이나 근거를 주장하지 않는 상태라 메시지를 만들지 않았습니다.' }));
    const btn = h('button', { class: 'btn', type: 'button', text: '메시지 복사' }); btn.addEventListener('click', () => copyText(r.message, btn));
    const sec = section('④', '업체에 보낼 메시지', '원문 대조를 통과한 근거만 넣었습니다.', hanjaNote(r.message), h('div', { class: 'msg', text: r.message }));
    sec.querySelector('.sec-head').append(h('span', { class: 'right' }, btn));
    return sec;
  }
  function checklistCard(r) {
    const list = r.checklist || []; if (!list.length) return null;
    return section('⑤', '접수 준비표', '1372 소비자상담센터·소비자24 접수 전에 준비할 것',
      h('ul', { class: 'check' }, list.map((c) => h('li', {}, h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', { text: c.item }), h('span', { class: 'chip ' + (c.official ? 'chip-line' : 'chip-missing'), text: c.official ? '증빙' : '참고' })))));
  }

  // ---------- agent panel ----------
  function agentCard(r) {
    const out = h('div', { style: 'margin-top:16px' });
    const checkBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'AutoRAG Agent로 함께 확인할 조항 찾기' });
    const q = h('input', { class: 'text-in', type: 'text', id: 'askInput', placeholder: '후속 질문 (예: 사은품 값을 따로 청구한다는데요?)', 'aria-label': '후속 질문' });
    const askBtn = h('button', { class: 'btn', type: 'button', text: 'Agent에 질문' });
    let busy = false;
    async function run(kind, question) {
      if (busy) return; busy = true; checkBtn.disabled = askBtn.disabled = true;
      const t0 = performance.now();
      const el = h('span', { class: 'mono', text: '0:00' });
      const running = h('div', { class: 'agent-run', role: 'status' }, 'AutoRAG Agent가 원문 폴더를 읽고 있습니다. 경과 ', el, '. 몇 분 걸릴 수 있습니다. 주 결과는 그대로 볼 수 있습니다.');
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
                h('h3', { class: 'agent-h', text: 'AutoRAG Agent 답변 (원문 대조를 거치지 않은 모델 글)' }),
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
    return section(null, 'AutoRAG Agent 교차 확인', '같은 업종 표의 주·비고, 상위 법령, 직전판에서 함께 볼 줄을 찾습니다. 인용은 원문 대조를 통과한 것만 올립니다.',
      h('div', {}, checkBtn), h('div', { class: 'ask' }, q, askBtn), out);
  }

  function render(r) {
    const root = $('result'); const y = window.scrollY; root.textContent = '';
    const info = r.indexInfo || {};
    const parts = [
      r.partial ? h('div', { class: 'partial-note', role: 'status' }, h('span', { class: 'chip chip-warn', text: '작성 중' }), '금액 계산까지 끝났습니다. 법령 점검표와 업체에 보낼 메시지는 아직 작성 중입니다.') : null,
      editionBanner(r), statusBanner(r), structuredCard(r), rowsCard(r), r.status === '적용 대상 아님' ? null : calcCard(r), sideBySideCard(r), lawCard(r), messageCard(r), checklistCard(r), r.partial ? null : agentCard(r),
      h('p', { class: 'note', style: 'margin:0 4px' }, `색인 기준: 고시 ${info.noticeNo || '제2025-14호'}, 시행 ${info.effectiveDate || '2025-12-18'}` + (info.collectedAt ? `, 원문 수집 ${info.collectedAt}` : '') + '. ',
        h('strong', { text: r.disclaimer || '권고 기준 적용 결과이며 법률 자문이 아님' }), '. 개별 약정과 사실관계에 따라 달라질 수 있습니다.'),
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
    running = true; $('runBtn').disabled = true; $('runBtn').textContent = '실행 중';
    note.className = 'run-note'; note.textContent = '단계별 진행 상황은 오른쪽(모바일은 아래) 진행 단계에 표시됩니다.';
    buildSteps(); startTicker();
    const root = $('result'); root.textContent = '';
    root.append(h('div', { class: 'card placeholder' }, h('p', { class: 'ph-title', text: '기준 행을 찾고 있습니다' }), h('p', { text: '검색은 AutoRAG가, 해석은 Qwen이, 원문 대조와 계산은 코드가 합니다.' })));
    let finished = false, shown = false;
    const show = (r) => { render(r); window.__lastResult = r; if (!shown && window.matchMedia('(max-width: 1100px)').matches) $('result').scrollIntoView({ block: 'start' }); shown = true; };
    const fail = (msg) => {
      finished = true; stopTicker(performance.now() - runStart);
      for (const [k] of stepStart) onStep({ step: k, state: 'error' });
      root.textContent = ''; root.append(h('div', { class: 'errbox', role: 'alert', text: msg }));
      note.className = 'run-note err'; note.textContent = '끝내지 못했습니다.';
    };
    try {
      await postSSE('/api/case', { situation }, {
        mode: (m) => setMode(m.mode), step: onStep, call: addCall,
        error: (e) => fail(e.message || '분석을 끝내지 못했습니다.'),
        partial: (r) => { if (finished) return; note.textContent = `금액 계산 완료(${((performance.now() - runStart) / 1000).toFixed(1)}s). 법령 점검표와 메시지를 작성 중입니다.`; show({ ...r, partial: true }); },
        result: (r) => { finished = true; stopTicker(r.ms ?? performance.now() - runStart); note.textContent = '완료'; show({ ...r, partial: false }); },
      }, 120000);
      if (!finished) fail('서버 응답이 중간에 끊겼습니다. 네트워크를 확인하고 다시 실행해 주세요.');
    } catch (e) { fail(e.message && e.message !== 'Failed to fetch' ? e.message : '서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인해 주세요.'); }
    finally { stopTicker(); running = false; $('runBtn').disabled = false; $('runBtn').textContent = '기준 대조 실행'; pollCalls(); }
  }

  // ---------- init ----------
  const FALLBACK_EXAMPLES = [{ id: 'gym', label: '헬스장 해지', situation: '헬스장 1년권을 2026년 10월 10일에 120만 원에 현장 결제했고(이용 기간 2026-10-10~2027-10-09, 365일) 61일 이용 후 2026년 12월 10일에 해지를 통보했습니다. 업체는 할인가 계약이라 정가로 빼고 위약금 20%를 떼면 56만 원이라고 합니다.' }];
  function buildExamples(list) {
    const box = $('examples'); box.textContent = '';
    box.append(h('span', { class: 'muted', style: 'font-size:13px;align-self:center', text: '예시' }));
    list.forEach((ex) => {
      const b = h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false', text: ex.label });
      b.addEventListener('click', () => {
        $('situation').value = ex.situation;
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
        $('situation').focus();
      });
      box.append(b);
    });
  }
  async function init() {
    buildSteps();
    $('runBtn').addEventListener('click', runCase);
    $('situation').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) runCase(); });
    try { const j = await (await fetch('/api/examples')).json(); buildExamples(j.examples || FALLBACK_EXAMPLES); } catch { buildExamples(FALLBACK_EXAMPLES); }
    try { const j = await (await fetch('/api/health')).json(); setMode(j.mode); } catch { /* badge stays hidden */ }
    pollCalls(); setInterval(pollCalls, 5000);
  }
  init();
})();
