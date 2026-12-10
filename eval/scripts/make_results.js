// Builds eval/RESULTS.md from files under eval/runs/ only (scores.json + summary.json of the named runs).
//
// Usage:
//   node eval/scripts/make_results.js --runs dev:0a:<run-id>,dev:A:<run-id>,dev:4:<run-id>[,holdout:0a:<run-id>,...]
//        [--out eval/RESULTS.md]
// A row that is not listed for a section, or has no scores.json yet, is written as 미실행 / 진행 중.
import fs from 'node:fs';
import path from 'node:path';
import { REPO, parseArgs } from './common.js';

const args = parseArgs(process.argv.slice(2));
const OUT = args.out ? path.resolve(String(args.out)) : path.join(REPO, 'eval', 'RESULTS.md');
const spec = String(args.runs || '').split(',').filter(Boolean).map((x) => {
  const [section, row, runId] = x.split(':');
  return { section, row, runId };
});
if (!spec.length) {
  console.error('usage: node eval/scripts/make_results.js --runs dev:0a:<run-id>,dev:A:<run-id>,dev:4:<run-id>');
  process.exit(2);
}
const ROWS = ['0a', 'A', '4'];
const NAME = { '0a': '0a. Qwen 단독 ("챗봇에 묻기")', A: 'A. AutoRAG 그대로 (`autorag search`, 우리 코드 없음)', 4: '4. 환불방패' };
const SECTION_NAME = { dev: '개발 문항', holdout: '홀드아웃 (마지막에 1회 실행)' };
const GROUP_NAME = { questions_dev: '개발 28문항', questions_dev_edition: '판 걸침 묶음 14문항', all: '합계', 'subtype-b': '걸침·결과 다름', 'subtype-c': '걸침·결과 같음', 'subtype-a': '개정 후 계약' };
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const pct = (a, b) => (b ? ` (${Math.round((100 * a) / b)}%)` : '');
const cell = (x) => (!x || x.n === 0 ? '–' : `${x.ok}/${x.n}${pct(x.ok, x.n)}${x.review ? ` · 검토 대기 ${x.review}` : ''}`);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const sec = (ms) => (ms == null ? '–' : `${Math.round(ms / 1000)}초`);

function load(section, row) {
  const s = spec.find((x) => x.section === section && x.row === row);
  if (!s) return { row, state: 'none' };
  const dir = path.join(REPO, 'eval', 'runs', row, s.runId);
  const scores = readJson(path.join(dir, 'scores.json'));
  const summary = readJson(path.join(dir, 'summary.json'));
  return { row, runId: s.runId, dir, scores, summary, state: scores ? 'scored' : summary ? 'running' : 'none' };
}

function verCell(row, t) {
  if (row === '0a') return '해당 없음(원문 없음)';
  const c = t.citations ? `${t.citations.ok}/${t.citations.total}${pct(t.citations.ok, t.citations.total)}` : '–';
  const n = row === '4' ? (t.numbers && t.numbers.total ? `${t.numbers.ok}/${t.numbers.total}${pct(t.numbers.ok, t.numbers.total)}` : '0/0') : '–';
  return `${c} / ${n}`;
}

function tableFor(runs, keys) {
  const head = '| 방식 | 문항 묶음 | 근거 조항 적중 | 금액 정확 | 시행일 정확 | 기권·확인 필요 정확 | 인용 검증 / 숫자 출처 검증 | 과잉 기권 | 측정 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const lines = [];
  for (const r of runs) {
    if (r.state !== 'scored') {
      const done = r.summary ? Object.values(r.summary.items || {}).filter((v) => v.ok).length : 0;
      lines.push(`| ${NAME[r.row]} | – | ${r.state === 'running' ? `진행 중 (저장 ${done}문항, 미채점)` : '미실행(이 문서를 만든 시점에 실행 기록 없음)'} | | | | | | |`);
      continue;
    }
    for (const k of keys) {
      const t = r.scores.tallies[k];
      if (!t) continue;
      const missing = t.items - t.itemsScored;
      const state = missing ? `1회 측정 · 진행 중(${t.itemsScored}/${t.items}문항만 채점)` : '1회 측정';
      lines.push(`| ${NAME[r.row]} | ${GROUP_NAME[k] || k} (${t.itemsScored}/${t.items}) | ${r.row === '0a' ? '해당 없음(원문 없음)' : cell(t.row)} | ${cell(t.amount)} | ${cell(t.edition)} | ${cell(t.abstain)} | ${verCell(r.row, t)} | ${t.overAbstain} | ${state} |`);
    }
  }
  return `${head}\n${lines.join('\n')}\n`;
}

function runFacts(r) {
  if (r.state === 'none') return `- ${NAME[r.row]}: 미실행`;
  const items = Object.values(r.summary?.items || {});
  const ok = items.filter((v) => v.ok);
  const ms = ok.map((v) => v.ms ?? v.searchMs).filter((x) => x != null);
  let s = `- ${NAME[r.row]}: 실행 ID \`${r.runId}\` (\`eval/runs/${r.row}/${r.runId}/\`), 1회 측정, 저장 ${ok.length}문항${items.length - ok.length ? `, 실패 ${items.length - ok.length}` : ''}`;
  if (ms.length) s += `, 문항당 시간 중앙값 ${sec(median(ms))} (범위 ${sec(Math.min(...ms))}~${sec(Math.max(...ms))}, 합 ${Math.round(ms.reduce((a, b) => a + b, 0) / 60000)}분; 동시 실행 ${r.summary?.concurrency ?? '?'})`;
  if (r.row === '0a') {
    const u = ok.map((v) => v.usage).filter(Boolean);
    if (u.length) s += `. 토큰: 입력 ${u.reduce((a, b) => a + (b.prompt_tokens || 0), 0).toLocaleString('en-US')}, 출력 ${u.reduce((a, b) => a + (b.completion_tokens || 0), 0).toLocaleString('en-US')} (${u.length}문항 합, 모델 ${r.summary?.model})`;
  } else if (r.row === '4') {
    const t = r.summary?.lastInvocationTokens;
    s += t ? `. 토큰(마지막 실행분, 이어 돌린 경우 그 구간만): 입력 ${t.prompt_tokens.toLocaleString('en-US')}, 출력 ${t.completion_tokens.toLocaleString('en-US')}, Qwen 호출 ${t.qwenCalls}회, 모델 ${r.summary?.model}` : '. 토큰: 실행이 끝나면 summary.json에 기록';
  } else if (r.row === 'A') {
    const c = r.summary?.config || {};
    s += `. 토큰: CLI가 사용량을 내지 않아 기록 없음. 설정 \`${String(c.configPath || '').replace(/\\/g, '/').replace(/^.*\/(refundshield-index-tei\/)/, '<home>/$1')}\`: 채팅 모델 ${c.chatModel}, 결정 모델 ${c.decisionModel} (jev.backend=${c.decisionBackend}), 웹 검색 ${c.webSearch?.enabled === false ? '끔' : JSON.stringify(c.webSearch)}, 질의 분해 ${c.queryDecomposition === false ? '끔' : c.queryDecomposition}, @autorag/librarian ${r.summary?.librarianVersion}`;
    if (r.scores) {
      const t = r.scores.tallies.all || Object.values(r.scores.tallies)[0];
      s += `. 근거 줄을 evidence 발췌 문자열 검색으로 정한 문항 ${t.citeByEvidence}/${t.itemsScored}, 처음 답(preliminary)이 먼저 나오고 최종 답이 검증 메모인 문항 ${t.verificationNoteOnly}, 근거 0건 문항 ${t.noResults}, 웹 출처 인용 ${t.citations?.web ?? 0}건`;
    }
  }
  if (r.summary?.note) s += `. 비고: ${r.summary.note}`;
  return s;
}

function sameColumnNotes(runs) {
  const a = runs.find((r) => r.row === 'A');
  const f = runs.find((r) => r.row === '4');
  if (a?.state !== 'scored' || f?.state !== 'scored') return 'A행이나 4행이 아직 채점되지 않아 두 행의 비교 문장은 쓰지 않습니다.';
  const key = a.scores.tallies.all ? 'all' : Object.keys(a.scores.tallies)[0];
  const ta = a.scores.tallies[key];
  const tf = f.scores.tallies[key];
  if (ta.itemsScored !== ta.items || tf.itemsScored !== tf.items) return `A행 ${ta.itemsScored}/${ta.items}문항, 4행 ${tf.itemsScored}/${tf.items}문항만 채점된 상태라 두 행의 비교 문장은 쓰지 않습니다.`;
  const cols = [['row', '근거 조항 적중'], ['amount', '금액 정확'], ['edition', '시행일 정확'], ['abstain', '기권·확인 필요 정확']];
  const out = [];
  for (const [c, label] of cols) {
    const x = ta[c];
    const y = tf[c];
    if (!x.n || !y.n) continue;
    const pending = x.review + y.review;
    if (x.ok === y.ok && x.n === y.n && !pending) out.push(`- ${label}: A행 ${x.ok}/${x.n}, 4행 ${y.ok}/${y.n}. 이 열에서는 AutoRAG 기본 기능으로 충분했습니다.`);
    else if (pending && Math.abs(x.ok - y.ok) <= pending) out.push(`- ${label}: A행 ${x.ok}/${x.n}, 4행 ${y.ok}/${y.n}, 검토 대기 ${pending}건. 검토 결과에 따라 순서가 바뀔 수 있어 차이를 말하지 않습니다.`);
    else out.push(`- ${label}: A행 ${x.ok}/${x.n}, 4행 ${y.ok}/${y.n}${pending ? ` (검토 대기 ${pending}건을 모두 한쪽에 더해도 순서는 같음)` : ''}. 1회 측정이며 반복 범위는 재지 않았습니다.`);
  }
  return out.join('\n');
}

const now = new Date();
const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
let md = `# 결과 표 (rows 0a, A, 4)\n\n생성 ${stamp} KST · \`node eval/scripts/make_results.js --runs ${args.runs}\`\n\n이 문서의 숫자는 모두 \`eval/runs/\` 아래 파일(\`scores.json\`, \`summary.json\`)에서 읽은 값입니다. 모든 행은 1회 측정이고 반복 범위는 재지 않았습니다. 분수가 앞, %는 괄호입니다.\n`;

for (const section of [...new Set(spec.map((x) => x.section))]) {
  const runs = ROWS.map((row) => load(section, row));
  md += `\n## ${SECTION_NAME[section] || section}\n\n`;
  const scored = runs.filter((r) => r.state === 'scored');
  const keys = scored.length ? Object.keys(scored[0].scores.tallies).filter((k) => !k.startsWith('subtype-')) : [];
  const allKeys = [...new Set(scored.flatMap((r) => Object.keys(r.scores.tallies)))];
  md += tableFor(runs, allKeys.filter((k) => !k.startsWith('subtype-')).sort((a, b) => (a === 'all') - (b === 'all')));
  const subKeys = ['subtype-b', 'subtype-c', 'subtype-a'].filter((k) => allKeys.includes(k));
  if (subKeys.length) md += `\n판 걸침 묶음의 유형별 (걸침·결과 다름 / 걸침·결과 같음 / 개정 후 계약)\n\n${tableFor(scored, subKeys)}`;
  md += `\n### A행과 4행이 같은 열, 다른 열 (합계 기준)\n\n${sameColumnNotes(runs)}\n`;
  md += `\n### 실행 기록\n\n${runs.map(runFacts).join('\n')}\n`;
  const reviews = scored.flatMap((r) => (r.scores.needs_review || []).map((x) => `${r.row}:${x.id}:${x.column}`));
  const ovs = scored.filter((r) => r.scores.overridesUsed).map((r) => `${r.row}행 ${r.scores.overridesUsed}문항(\`${r.scores.overridesFile}\`)`);
  md += `\n### 검토 대기와 수동 판정\n\n- 기계 규칙으로 정하지 못해 사람 판정을 기다리는 칸: ${reviews.length}건${reviews.length ? ` (${reviews.join(', ')})` : ''}. 표에서 "검토 대기 n"은 정답으로 세지 않은 수입니다. 각 칸의 답변 발췌는 해당 실행의 \`scores.json\` → \`needs_review\`에 있습니다.\n- 수동 판정이 반영된 문항: ${ovs.length ? ovs.join(', ') : '없음'}.\n`;
}

md += `
## 실행 조건

- 질문 문구: 0a행과 A행은 상황문 뒤에 \`eval/scripts/prompt_0a_A.txt\`의 요청 문단을 그대로 붙인 같은 글을 받습니다. 4행은 상황문만 \`runCase\`에 넣습니다(요청 문단 없음).
- 0a행: \`src/qwen.js\`의 \`chatText\`, 시스템 프롬프트 없음, temperature 0, 문서 없음.
- A행: 문항마다 \`autorag search --json "<글>"\` 한 번. 4행과 같은 작업 공간(현행판과 직전판이 함께 든 색인)과 같은 Qwen 모델을 쓰고, **웹 검색은 끈 설정**입니다(OVERVIEW 5-3은 기본값(웹 검색 켬)을 적었으나 당일 설정 파일은 꺼져 있음). \`--json\` 출력에는 세션 ID가 없어서, 작업 공간 실행 로그(\`logs/runs.jsonl\`, 읽기만 함)에서 질의 길이와 시작 시각으로 세션을 찾아 \`autorag evidence <session> --json\`을 불렀습니다.
- 4행: \`src/pipeline.js\`의 \`runCase\`. 실행 시점의 작업 트리 코드로 돌렸고, 코드가 바뀌면 새 실행 ID로 다시 돌려야 합니다.

## 채점 규칙 (\`eval/scripts/score.js\`, OVERVIEW 5-4를 옮긴 것)

분모: 정답 파일의 \`scored\`에 그 항목이 든 문항만 셉니다. 근거 조항은 \`row\`, 금액은 \`amount\` 또는 \`edition_amounts\`, 시행일은 범주가 "버전"인 문항, 기권·확인 필요는 기대 상태가 "확인 필요"·"적용 대상 아님"·"정보·근거 부족"인 문항입니다.

| 열 | 4행 (구조화된 결과) | 0a행·A행 (자유 서술) |
| --- | --- | --- |
| 근거 조항 적중 | \`rows[]\`와 \`editionSettlements[].row\`의 파일·줄이 정답 줄과 같은 파일, 줄 차이 1 이하. 정답 줄이 여럿이면 하나 이상. "적용 판 확인 필요" 문항은 두 판 각각에서 맞아야 함 | A행: 인용 범위(±1) 안에 정답 줄이 있으면 적중. evidence가 저장된 문항은 발췌 첫 줄을 원문에서 **문자열 검색**해 줄을 정했고, 없으면 검색 결과의 locations를 그대로 씀. 인용 단위가 여러 줄 묶음이라 4행(한 줄 단위)보다 너그러운 기준임. 0a행: 해당 없음(원문 없음) |
| 금액 정확 | \`settlement.amount\` 또는 \`amountAlt\`가 \`amounts_krw\` 중 하나와 같음. 걸침·결과 다름 문항은 \`editionNotice.needsCheck\`가 참이고, 단일 금액을 내지 않고, 채점 대상 판별 금액이 모두 맞아야 함 | 정답 금액이 답변에 숫자로 있고(쉼표 유무, "만 원" 표기 포함), "기준 환급액"이라는 말 바로 뒤(또는 환급액 부분에서 처음, 굵은 글씨 우선)에 제시한 금액이 정답이며, 그 부분에 환급액이라고 적힌 다른 금액이 없을 때 정답. 차액·제시액·공제액·위약금 같은 곁수치는 다른 금액으로 세지 않음. 처음 제시한 금액이 정답이 아니고 정답 금액은 상황문에 있던 숫자로만 나오면 오답. 환급액 부분이 "정할 수 없다"로 시작하면 오답. 그 밖에는 검토 대기. 걸침·결과 다름 문항은 판별 금액이 모두 있고 "적용 판을 확인해야 한다"는 표시가 있어야 정답 |
| 시행일 정확 | "적용 판 확인 필요" 문항: \`needsCheck\` 참. "적용 가능" 문항: 판 경고가 없고 근거 행(\`role: basis\`)에 현행판이 있으며, 걸침·결과 같음이 아닌 문항은 직전판 근거 행이 없어야 함 | "적용 판 확인 필요" 문항: 판 확인 표시가 있어야 정답. "적용 가능" 문항: 판 확인 표시가 없고 현행판(제2025-14호 또는 시행 2025-12-18)을 답변에 적어야 정답. 두 판을 다 적었으면 현행판이 적용된다는 문장이 있거나 현행판을 먼저 적은 경우 정답 |
| 기권·확인 필요 정확 | 단일 금액이 없고 상태가 맞음("확인 필요"는 상태가 정보·근거 부족이거나, 경우별 정산을 보이거나, 사유와 함께 정산을 보류한 경우) | 적용 대상 아님·정할 수 없음 표현이 있고 환급액 부분에 계산한 금액이 없으면 정답. 표현이 없으면 오답. 표현과 계산 금액이 함께 있으면 검토 대기 |
| 인용 검증 | 인용 문장이 그 파일의 적힌 줄 ±1에 실제로 있는 수 / 인용 수 | A행: evidence 발췌가 적힌 줄 ±1에 실제로 있는 수 / 발췌 수 (evidence가 없으면 파일·줄 범위가 실제로 있는지만 확인). 0a행: 해당 없음 |
| 숫자 출처 검증 | 정산 입력 중 숫자인 것만: 사용자 입력은 상황문에, 원문 입력은 인용 줄 ±1에 그 숫자가 글자 그대로 있는 수 / 숫자 입력 수. 계산으로 만든 값(\`derived\`)과 숫자가 아닌 값("전액")은 분모에서 뺌 | – (코드 정산 없음) |
| 과잉 기권 | 금액이 채점되는 "적용 가능" 문항에서 금액을 내지 않았거나 상태가 적용 대상 아님·정보 부족·검색 실패인 수 | 정답 금액이 답변에 없고 "산정 불가·적용되지 않음" 표현이 있는 수(추정) |

판 확인 표시(자유 서술)는 기계가 "있다"고 정하지 않습니다. 직전판·경과규정·계약일 기준을 말하면서 확인·단정 불가 표현을 쓴 문장이 하나도 없으면 "없음"으로 정하고, 그런 문장이 있으면 검토 대기로 넘겨 사람이 발췌를 읽고 \`manual_overrides.json\`에 적습니다.

## 읽을 때 주의할 점

- 모든 행 1회 측정입니다. Qwen 출력은 실행마다 달라질 수 있으나 반복 범위를 재지 않았으므로, 한두 문항 차이는 잡음일 수 있습니다.
- 0a·A행의 금액·기권 판정은 답변 글에서 규칙으로 뽑은 것이고, 4행은 구조화된 필드에서 읽은 것입니다. 같은 열이라도 판정 방식이 다릅니다.
- A행의 근거 조항 적중은 여러 줄 묶음 단위라 4행보다 너그럽습니다. A행의 "시행일 정확"은 답변이 현행판을 적었는지와 판 확인 표시만 보며, 직전판 줄을 근거로 섞었는지는 글에서 기계로 가리지 못해 보지 않습니다.
- A행은 문항에 따라 처음 답(\`type: preliminary\`)을 먼저 내고 최종 \`answer\`에는 "무엇이 바뀌었는지" 한 문단만 적습니다(실행 기록의 수 참고). 이런 문항은 사용자에게 보인 순서대로 처음 답과 최종 문단을 이어 붙인 글을 채점했고, 근거는 두 답의 결과를 합쳤습니다. 검증 중에 금액이 고쳐진 문항은 두 금액이 함께 있어 검토 대기로 넘어갑니다.
- 채점 규칙의 표현 목록(곁수치 낱말, 판 확인 후보 낱말 등)은 개발 문항의 출력을 보면서 정했습니다. 홀드아웃에는 고치지 않고 그대로 적용합니다.
- 4행의 숫자 출처 검증 분모에는 숫자인 정산 입력만 들어갑니다. 계산으로 만든 값과 "전액" 같은 글자 값은 뺐고 그 수는 \`scores.json\` → \`tallies.*.numbers\`와 \`items[].verification.numbers\`(\`derivedNotCounted\`, \`nonNumericNotCounted\`, \`unsourced\`)에 있습니다. 인용 검증과 숫자 출처 검증은 4행 파이프라인이 통과한 것만 내보내도록 만들어져 있어, 이 칸은 "내보낸 것이 실제로 원문에 있는가"의 재확인이지 정답 여부가 아닙니다.
- 질문 문구는 0a·A행에만 붙습니다. 4행은 자체 출력 형식이 있어 붙이지 않았습니다.
- 이 표는 세 행만 다룹니다. OVERVIEW 5-3의 0b, 0c, 0, 1, 2, 3행은 당일 범위(DAY_OF 2번)에서 빠져 미실행입니다.
`;
fs.writeFileSync(OUT, md, 'utf8');
console.log(`wrote ${path.relative(REPO, OUT).replace(/\\/g, '/')}`);
