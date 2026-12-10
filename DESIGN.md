# DESIGN.md: 3R screen

Scope: `public/index.html`, `public/styles.css`, `public/app.js`. Static files, no build step, no CDN, no web fonts (venue Wi-Fi drops).

## Direction

An official form, not a chat product. The page is one printed-looking document (numbered sections ①–⑤ in a fixed order) with a "machine room" column beside it (pipeline steps and the call log). Content decides hierarchy: verbatim source rows, file:line citations, 고시 번호 and 시행일 carry the weight; decoration carries none. No gradients, glow, shadows or animation.

Reference actually retrieved (Inspo MCP, 2026-12-10): Formafantasma, https://formafantasma.com. Taken from it: document-like page on white, numbered sections, one ink accent colour. Nothing else from the search fit a dense citation tool, so no other reference is claimed. UI/UX Pro Max check was skipped for time.

## Layout

- Desktop (recording view 1440x900): container 1416 px, 2 columns: document `1fr` + side column 412 px, gap 16. The side column is sticky and full height so 진행 단계 and 호출 기록 stay on screen while the document scrolls.
- Below 1100 px: single column in the order input, side (call list capped at 260 px), result. Below 640 px: two-column blocks (two editions, totals) stack.
- Result order is fixed: 적용 판 확인 필요 banner (only when `needsCheck`, always before any amount), status banner, 구조화 카드, ① 기준 대조표, ② 계산 내역, 구간표 나란히 보기, ③ 법령 점검표, ④ 메시지, ⑤ 접수 준비표, AutoRAG Agent panel, footer line.

## Palette

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#f4f3ef` | page |
| `--surface` / `--surface-2` | `#ffffff` / `#faf9f6` | cards / inset blocks |
| `--ink` / `--ink-2` / `--ink-3` | `#16181d` / `#434956` / `#636a78` | text, secondary, labels (all at least 4.5:1 on white) |
| `--line` / `--line-2` | `#d9d7d0` / `#e8e6e0` | borders, row rules |
| `--accent` / `--accent-bg` | `#1e3a8a` / `#e9eefa` | primary button, 기준 환급액, source chips, "내 행", Qwen |
| `--warn` / `--warn-bg` / `--warn-line` | `#7a4300` / `#fff2d9` / `#d9982b` | 적용 판 확인 필요, 조건부, 정보 부족, "다음 경계" |
| `--ok` / `--ok-bg` | `#17603a` / `#e4f3ea` | 해당, 적용 조건 충족, call success |
| `--err` / `--err-bg` | `#9b1c1c` / `#fbe7e5` | 검색 실패, errors, call failure |
| `--teal` / `--teal-bg` | `#0d5a5f` / `#e1f1f1` | AutoRAG 검색 |
| `--violet` / `--violet-bg` | `#57277f` / `#f0e8f8` | AutoRAG Agent |
| `--mute-bg` | `#eeede8` | neutral chips (코드, 해당 없음, 사용자 입력) |

Colour never carries meaning alone: every chip has a text label.

## Type

- Sans: `"Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif` (system only).
- Mono (file:line, formula, ms, tokens, model id): `"D2Coding", Consolas, "Cascadia Mono", monospace`, tabular numbers.
- Scale: 12 (labels, chips, meta) / 13 (notes, side column) / 14 (quotes, tables) / 15 (body) / 17 (section titles, formula) / 20 (brand, edition banner) / 26 (amounts). Weights 400, 600, 700, 800. Line height 1.6. `word-break: keep-all`.

## Spacing, radius, borders

- Spacing: 4, 8, 12, 16, 20, 24, 32.
- Radius: 6 px for cards and blocks, 4 px for chips, buttons and inputs. No shadows; 1 px borders. Emphasis is a 2 px accent border (기준 환급액) or a 3–6 px left rule (quotes, banners, highlighted rows).

## Components and states

- Button: default, hover (darker border), active, `aria-pressed` (selected example), disabled (grey, "실행 중"); primary is solid accent. Minimum height 34 px (40 px on mobile and for primary).
- Focus: 3 px accent outline with 2 px offset on every interactive element; skip link at the top.
- Step row: 대기 (muted), 진행 중 (accent background, live ms), 완료 (ms in green), 오류 (red). Each row names who does it: Qwen, AutoRAG 검색, 코드.
- Call row: kind chip, model id, purpose, ms, tokens, time, 성공/실패. Newest first so the latest call is visible without scrolling. Replayed fixture calls carry a dashed "모의" chip and the header shows "모의 데이터 재생 중(실제 호출 아님)".
- Source chip: `relPath:line` in mono on accent background; "사용자 입력" neutral; derived values outlined with "계산: …".
- Amounts: one emphasised total only when a single edition applies. When `needsCheck`, two neutral columns, one per edition, with no single total. Withheld amounts show a dashed box with the reason instead of a number.
- 구간표 나란히 보기: line numbers in a gutter; "내 행" accent rule and chip, "다음 경계" amber rule and chip; one sentence for the next boundary date.
- Empty, loading and error: placeholder card before the first run, "기준 행을 찾고 있습니다" while running, red box with a plain sentence on failure. "검색 실패" is shown as such and says it does not mean there is no basis.
- Agent: honest running state with elapsed m:ss, cards titled "함께 확인할 조항", a line "원문 대조 실패 N건".
- Partial result: the SSE event `partial` (settlement final) renders the banners, 구조화 카드, ①, ② and 구간표 at once; ③ and ④ show a dashed "작성 중" block and an amber "작성 중" strip sits on top until the final `result`. The Agent panel appears only with the final result.
- Amount label: taken from `settlement.amountLabel` ("기준 환급액(공정위 고시 기준)" or "기준 위약금(공정위 고시 기준)"); for 위약금 the vendor figure is "업체 청구액". `amountAlt`/`differenceAlt`/`altNote` and the 버림/반올림 pair are notes under the totals.
- Agent result: verified cards first under "함께 확인할 조항 (원문 대조 통과)"; the free model text sits below in a dashed inset titled "AutoRAG Agent 답변 (원문 대조를 거치지 않은 모델 글)".
- Model-text guard: model-written text containing CJK ideographs gets an amber notice next to it; the text itself is never altered.
- Step summaries are one line with ellipsis (full text in `title`) so 호출 기록 keeps its height at 1440x900.
- SSE reads stop after 120 s (case) or 330 s (agent) without an event and say so; buttons and timers are restored in `finally`.
- Motion: none. `prefers-reduced-motion` needs no alternative.

## Wording

"기준 환급액(공정위 고시 기준)". Never "법정 환급액", "불법", "돌려받을 수 있습니다", "유리한 조항". Footer always carries "권고 기준 적용 결과이며 법률 자문이 아님" and 색인 기준(고시 제2025-14호, 시행 2025-12-18). No timing or count appears in UI copy unless it was measured in that run.

## 내 자료 (added 2026-12-10, 3R direction)

The screen shows who did what. Ownership colours are fixed and used for chips, step rows, call rows and source chips alike:

| Owner | Token | Used for |
| --- | --- | --- |
| AutoRAG Agent | `--violet` / `--violet-bg` | exploring the connected folder, pinned call rows, `내 자료 파일:줄` source chips, the evidence card's left rule |
| AutoRAG 검색 | `--teal` / `--teal-bg` | retrieval over the 고시·법령 index, result saving |
| Qwen | `--accent` / `--accent-bg` (chip) | structuring, reading, message |
| 코드 | neutral chip (`--mute-bg`) | verification, edition, settlement, the 검증 내역 strip |

- Input: a two-row question box, the connected-folder chip (`연결된 내 자료 폴더 · N개 파일`, expandable, file names only), and the toggle `내 자료에서 찾기 (AutoRAG Agent)` (default on). Examples are two groups: short questions (toggle on) and input-only texts (toggle off).
- Progress: step 1 `내 자료 탐색 · AutoRAG Agent` starts on the page at submit, shows elapsed seconds and a two-line live progress line (latest text replaces the previous). No spinner; the ticking time and the changing line are the liveness signal.
- Result order: edition notice, status banner, 검증 내역 strip (통과한 인용 / 버린 인용 / 버린 숫자 / 버린 사실 + withheld reason), `AutoRAG Agent가 내 자료에서 찾은 것`, 구조화 카드, ① to ⑤, Agent follow-up.
- Source chips, three kinds: `.src-my` violet (내 자료 `파일:줄`), `.src` blue (고시·법령 `파일:줄`), `.src-user` dashed neutral (`입력 문장(자료 없음)`). A legend sits at the top of ② 계산 내역.
- 호출 기록: AutoRAG Agent calls are pinned above the scrolling list; a pending row with elapsed time is shown while the exploration runs. English purposes are mapped to Korean on display only.
- No new motion was added; `prefers-reduced-motion` behaviour is unchanged.
