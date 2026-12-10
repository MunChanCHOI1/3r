// Row 4: 환불방패. Calls runCase(situation) from src/pipeline.js with the situation text only
// (the fixed request sentence of rows 0a/A is not appended: the pipeline has its own structured output).
//
// Usage:
//   node eval/scripts/run_4.js --questions <file.jsonl> [--questions <file2.jsonl>] --run-id <id>
//        [--concurrency 2] [--ids a,b] [--limit n] [--timeout-min 10]
// Resumable (skips <id>.json; failures leave <id>.error.json and are retried next invocation).
// Prints ids, status-free timings and error classes only.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, parseArgs, asList, loadQuestions, sha256, runId, writeJson, pool, log, updateSummary, sleep } from './common.js';

const args = parseArgs(process.argv.slice(2));
const files = asList(args.questions);
if (!files.length) {
  console.error('usage: node eval/scripts/run_4.js --questions <file.jsonl> [--questions ...] --run-id <id>');
  process.exit(2);
}
const RUN_ID = args['run-id'] || runId('4-');
const OUT = path.join(REPO, 'eval', 'runs', '4', RUN_ID);
const CONC = Number(args.concurrency || 2);
const TIMEOUT_MS = Number(args['timeout-min'] || 10) * 60000;
fs.mkdirSync(OUT, { recursive: true });

const { runCase } = await import(pathToFileURL(path.join(REPO, 'src', 'pipeline.js')).href);
const { getCalls } = await import(pathToFileURL(path.join(REPO, 'src', 'calllog.js')).href);

function usageFor(result) {
  try {
    const [a, b] = result.callSeqRange || [];
    if (a == null || b == null) return null;
    const calls = getCalls({ sinceSeq: a - 1 }).filter((c) => c.seq <= b);
    const u = { calls: calls.length, qwenCalls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    for (const c of calls) {
      if (c.kind === 'qwen') u.qwenCalls++;
      u.prompt_tokens += c.usage?.prompt_tokens || 0;
      u.completion_tokens += c.usage?.completion_tokens || 0;
      u.total_tokens += c.usage?.total_tokens || 0;
    }
    // With concurrency > 1 the seq range of one case can include calls of another case.
    u.note = CONC > 1 ? 'seq range may include calls of concurrent cases; use the run total' : 'exact';
    return u;
  } catch {
    return null;
  }
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout after ${ms} ms`)), ms))]);

async function one(q) {
  const outFile = path.join(OUT, `${q.id}.json`);
  const errFile = path.join(OUT, `${q.id}.error.json`);
  if (fs.existsSync(outFile)) {
    log(q.id, 'skip (saved)');
    return;
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    try {
      const result = await withTimeout(runCase(q.question), TIMEOUT_MS);
      const ms = Date.now() - t0;
      // A '검색 실패' result on the first attempt is treated as a transient failure and retried once.
      if (result?.status === '검색 실패' && attempt < 2) {
        log(q.id, 'retry (검색 실패)');
        await sleep(10000);
        continue;
      }
      writeJson(outFile, { id: q.id, set: q.set, row: '4', runId: RUN_ID, at: new Date().toISOString(), questionSha256: sha256(q.question), attempt, ms, usage: usageFor(result), result });
      if (fs.existsSync(errFile)) fs.unlinkSync(errFile);
      updateSummary(path.join(OUT, 'summary.json'), { items: { [q.id]: { ok: true, set: q.set, ms, attempt } } });
      log(q.id, 'ok', `${Math.round(ms / 1000)}s`);
      return;
    } catch (e) {
      lastErr = String(e?.stack || e?.message || e).slice(0, 1500);
      log(q.id, 'fail', `attempt ${attempt}`, String(e?.name || 'Error'));
      writeJson(errFile, { id: q.id, set: q.set, at: new Date().toISOString(), attempt, error: lastErr });
      if (attempt < 2) await sleep(10000);
    }
  }
  updateSummary(path.join(OUT, 'summary.json'), { items: { [q.id]: { ok: false, set: q.set, error: (lastErr || '').slice(0, 200) } } });
}

const questions = loadQuestions(files, { ids: args.ids ? String(args.ids).split(',') : null, limit: args.limit });
const t0 = Date.now();
const seq0 = (() => {
  try {
    const c = getCalls({ sinceSeq: 0 });
    return c.length ? c[c.length - 1].seq : 0;
  } catch {
    return 0;
  }
})();
updateSummary(path.join(OUT, 'summary.json'), {
  row: '4', runId: RUN_ID, startedAt: new Date().toISOString(), input: 'situation text only (runCase)',
  model: process.env.QWEN_MODEL || 'qwen4-max', questionFiles: files.map((f) => path.basename(f)), concurrency: CONC, timeoutMs: TIMEOUT_MS,
});
log(`run 4 ${RUN_ID}: ${questions.length} items, concurrency ${CONC}`);
await pool(questions, CONC, one);
let tokens = null;
try {
  const calls = getCalls({ sinceSeq: seq0 });
  tokens = { calls: calls.length, qwenCalls: calls.filter((c) => c.kind === 'qwen').length, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  for (const c of calls) {
    tokens.prompt_tokens += c.usage?.prompt_tokens || 0;
    tokens.completion_tokens += c.usage?.completion_tokens || 0;
    tokens.total_tokens += c.usage?.total_tokens || 0;
  }
} catch {}
const sum = updateSummary(path.join(OUT, 'summary.json'), { finishedAt: new Date().toISOString(), lastInvocationMs: Date.now() - t0, lastInvocationTokens: tokens });
const vals = Object.values(sum.items || {});
log(`done: ok ${vals.filter((v) => v.ok).length}, failed ${vals.filter((v) => !v.ok).length}, ${Math.round((Date.now() - t0) / 1000)}s`);
process.exit(0);
