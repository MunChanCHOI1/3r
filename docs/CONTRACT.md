# Module contract (written 2026-12-10 13:15 KST, during the build window)

Design source: `docs/REFUND_SHIELD_OVERVIEW.md` sections 1-2, 3-3, 3-4, 4, 5 and `docs/DAY_OF.md`. `DAY_OF.md` wins on order and scope.

Stack: Node 24, ESM (`"type": "module"`), plain JavaScript, no dependencies beyond `@autorag/librarian@2.16.1` and `@nomadamas/minsync-native@0.7.6` (the npm cache is offline; do not add packages). HTTP server is `node:http`. Frontend is static files in `public/` (no build step).

## Hard rules for every writer

- Never open, read, grep, or print any file whose name contains `holdout` under `eval/` (questions, author input, private gold, labels, logs `*holdout*`). They are run once, at the end, by the orchestrator.
- Never print, log, or write the value of `DASHSCOPE_API_KEY` or `GEMINI_API_KEY`. Read the key from `process.env` only.
- Never run `autorag refresh`, and never modify anything under `~/refundshield-index*`, `~/refundshield-data`, `~/refundshield-prep`. They are read-only inputs. Do not edit `data/`, `eval/questions_*`, `eval/private/`, `eval/logs/`, `MANIFEST*.sha256`.
- Do not run any `git` command that writes (add, commit, stash, checkout, reset). The orchestrator commits.
- Stay inside the files you own. If you need a change in another owner's file, report it instead of editing.
- Wording rules of OVERVIEW 1-2 apply to every user-visible string: "기준 환급액(공정위 고시 기준)", never "법정 환급액", "불법", "돌려받을 수 있습니다"; always carry "권고 기준 적용 결과이며 법률 자문이 아님".
- Venue Wi-Fi drops. Every model call retries (network error, 429, 5xx) with backoff.

## Environment

| Name | Default |
| --- | --- |
| `DASHSCOPE_API_KEY` | set by the user (required) |
| `QWEN_MODEL` | `qwen4-max` |
| `QWEN_BASE_URL` | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| `AUTORAG_CONFIG` | `<home>/refundshield-index-tei/config.qwen.json` |
| `REFUND_DATA_DIR` | `./data` (same 93 `.txt` files as the indexed copy `<home>/refundshield-data`) |
| `PORT` | `5178` |

Embedding daemons already listen on 127.0.0.1:39268 (dense) and :39264 (sparse). Do not start or stop them.

## Corpus facts

- `data/gosi-2025-14/` current edition (고시 제2025-14호, 시행 2025-12-18), `data/gosi-2024-32/` previous edition (only the 8 tables that changed, plus body), `data/law/` statutes, `data/gosi-continuing/` 계속거래 고시.
- Each file: first two lines are header (`고시명 / 고시 번호 / 시행일`, `출처 URL / 수집일`). One table row = one line. Line numbers (1-based, header included) are the citation unit.
- Same table in both editions shares the `b2-NNN` prefix of the file name.
- Revision date constant: `2025-12-18`.

## Files and owners

| Owner | Files |
| --- | --- |
| foundation | `src/calllog.js`, `src/qwen.js`, `src/corpus.js`, `src/retrieve.js`, `src/agentcheck.js`, `src/report.js` |
| reasoning | `src/structure.js`, `src/edition.js`, `src/judge.js`, `src/verify.js`, `src/settle.js`, `src/lawcheck.js`, `src/message.js`, `src/pipeline.js`, `src/cli.js`, `test/*` |
| ui | `server.js`, `public/*`, `DESIGN.md` |
| eval | `eval/scripts/*`, `eval/runs/*`, `eval/RESULTS.md` |

## foundation API

```js
// src/calllog.js
logCall({ kind, model, purpose, ms, ok, usage, error, meta })   // kind: 'qwen' | 'autorag-lite' | 'autorag-agent' | 'autorag-report'
getCalls({ sinceSeq })  -> [{ seq, at, kind, model, purpose, ms, ok, usage, error, meta }]
onCall(listener)        -> unsubscribe
// also appends each record to runs/calls.jsonl (no keys, no auth headers)

// src/qwen.js   (OpenAI-compatible chat completions, fetch, retries, timeout)
chatJSON({ purpose, system, user, temperature = 0, maxTokens })  -> parsed object (throws after retries)
chatText({ purpose, system, user, temperature = 0, maxTokens })  -> string
QWEN_MODEL

// src/corpus.js
loadCorpus(dir?) -> corpus          // cached singleton
corpus.files: Map<relPath, FileRec> // relPath uses forward slashes, relative to data/, e.g. "gosi-2025-14/b2-028-예식업.txt"
FileRec = { relPath, lines: string[], title, noticeNo, effectiveDate /* 'YYYY-MM-DD' | null */,
            edition /* 'current' | 'previous' | 'law' | 'continuing' */, tableId /* 'b2-028' | null */ }
getLine(relPath, n) -> string | null          // 1-based
counterpartOf(relPath) -> relPath | null      // same tableId in the other edition
normalizeText(s) -> string                    // whitespace/punctuation-insensitive comparison form
locateQuote(relPath, quote, nearLine, tol = 1) -> lineNumber | null   // quote found at nearLine±tol
findQuote(relPath, quote) -> lineNumber | null                        // anywhere in the file
numbersInLine(relPath, n) -> string[]         // numeric tokens literally present in that line (e.g. "40", "1/10", "29", "10")

// src/retrieve.js  (createAutoRAGLite, one resident instance)
initRetriever() -> Promise<void>
retrieve(query, { topK = 10 }) -> Promise<{ hits: Hit[], unsearched: any[], ms }>
Hit = { relPath, lineStart, lineEnd, score, text }
buildBlocks(hits, { pad = 0, wholeFileIfLinesUnder = 60 }) -> Block[]
Block = { relPath, title, noticeNo, effectiveDate, edition, tableId, lines: [{ n, text }] }

// src/agentcheck.js  (AutoRAGAgent, readonly; slow: 1-3 min)
agentCrossCheck({ situation, appliedEdition, rows }) -> Promise<{ answer, cards: Card[], failedCount, ms }>
agentAsk({ question, appliedEdition }) -> Promise<{ answer, cards: Card[], failedCount, ms }>
Card = { relPath, line, quote, noticeNo, effectiveDate, edition, note }   // only citations that pass the source check

// src/report.js
saveReport(result) -> Promise<{ ok, where }>   // AutoRAGLite.recordReport(); no model call
```

## reasoning API

```js
// src/pipeline.js
runCase(situationText, { onStep } = {}) -> Promise<CaseResult>
// onStep({ step, label, state: 'start' | 'done' | 'error', ms, summary })
// steps in order: 'structure', 'retrieve', 'edition', 'lawcheck', 'judge', 'verify', 'settle', 'message', 'report'
```

`CaseResult` (JSON-serializable; ui and eval read exactly these names):

```js
{
  id, startedAt, ms, situation,
  structured: {
    industryCandidates: [string],            // 1-3
    paymentMethod,                            // '현장' | '온라인' | '할부' | '미상'
    amountPaid, vendorOffer,                  // number | null (KRW)
    contractDate, startDate, cancelDate, eventDate,   // 'YYYY-MM-DD' | null
    contractDays, elapsedDays, daysUntilEvent,        // number | null (code-derived when dates exist)
    usage, vendorClaim, counterpartyType,     // strings; counterpartyType: '사업자' | '개인' | '사업자 간' | '미상'
    missing: [string],                        // labels of values not in the text
    queries: { casual, formal }
  },
  status,              // '적용 가능' | '적용 대상 아님' | '정보·근거 부족' | '검색 실패'
  statusReason,
  editionNotice: {     // decided by code from dates and file headers, never by the model
    revisionDate: '2025-12-18',
    contractBeforeRevision: boolean | null,
    straddle: boolean,           // contract before, cancel/event on or after
    rowsDiffer: boolean | null,  // do the applicable rows differ between editions?
    needsCheck: boolean,         // straddle && rowsDiffer
    label                        // '적용 판 확인 필요' | null
  },
  rows: [{             // 기준 대조표; only citations that passed the source check
    relPath, line, text, title, noticeNo, effectiveDate, edition,
    badge,             // '권고 고시' | '법령'
    verdict,           // '해당' | '조건부'
    reason, role       // role: 'basis' | 'definition' | 'law'
  }],
  settlement: null | Settlement,           // single-edition result; null when withheld
  editionSettlements: [{ edition, noticeNo, effectiveDate, row: {relPath, line, text}, settlement }],  // filled when needsCheck (both editions)
  sideBySide: null | {                     // 구간표 나란히 보기; only for the bracket-table frame
    current:  { relPath, noticeNo, effectiveDate, rows: [{ line, text, isMine, isNextBoundary }] },
    previous: null | { relPath, noticeNo, effectiveDate, rows: [{ line, text, isMine, isNextBoundary }] },
    nextBoundary: null | { date, daysFromNow, text }
  },
  lawChecks: [{ item, result, reason, rows: [{relPath, line, text, title}], toConfirm }],
      // item: '전자상거래법 청약철회' | '방문판매법 계속거래' | '계속거래 고시' | '할부거래법' | '학원법' | '체육시설법'
      // result: '적용 조건 충족' | '해당 없음' | '정보 부족'
  scenarios: [{ label, condition, settlement }],   // "확인 필요" two-column case; may be empty
  message: string | null,                  // 업체에 보낼 메시지 (verified inputs only)
  checklist: [{ item, official: boolean }],// 접수 준비표, fixed text
  discarded: { quotes: number, numbers: number, notes: [string] },
  indexInfo: { noticeNo: '제2025-14호', effectiveDate: '2025-12-18', collectedAt },
  disclaimer: '권고 기준 적용 결과이며 법률 자문이 아님',
  callSeqRange: [fromSeq, toSeq]
}

Settlement = {
  frame,          // '이용 비례 공제' | '남은 날 구간표' | '교습 경과 구간' | '청약철회 전액 환급' | '내용연수 감가'
  formulaText,    // human-readable, e.g. "1,200,000 − 1,200,000 × 61/365 − 120,000"
  inputs: [{ name, value, source: { type: 'user' } | { type: 'line', relPath, line } | { type: 'derived', from } }],
  amount,         // KRW integer (기준 환급액) | null
  amountAlt,      // other admissible value when the source does not fix a counting rule (e.g. day counting) | null
  altNote,
  vendorOffer, difference,
  withheld: boolean, withheldReason
}
```

Rules that the pipeline enforces in code: a citation survives only if its text is found in that file at the stated line ±1; a number enters a formula only with a source; if any formula number lacks a source, `amount` is null and `withheld` is true; the edition is chosen from file headers and user dates; when `needsCheck`, no single amount is asserted (`settlement` null, `editionSettlements` filled).

## HTTP API (ui)

```
POST /api/case            { situation }                 -> SSE: event 'step' {…onStep}, event 'call' {call record}, event 'result' {CaseResult}, event 'error'
GET  /api/calls?since=N                                 -> { calls: [...] }
POST /api/agent/check     { caseId }                    -> SSE: 'call', 'result' { answer, cards, failedCount, ms }
POST /api/agent/ask       { caseId, question }          -> same
GET  /api/examples                                      -> demo situations (gym, wedding straddle, online course, private sale)
```
