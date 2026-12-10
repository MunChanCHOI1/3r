// Row 0a: Qwen alone ("ask a chatbot"). Same text as row A (situation + fixed request), no documents,
// no system prompt, temperature 0, via chatText from src/qwen.js.
//
// Usage:
//   node eval/scripts/run_0a.js --questions <file.jsonl> [--questions <file2.jsonl>] --run-id <id>
//        [--concurrency 4] [--ids a,b] [--limit n]
// Resumable (skips <id>.json). Prints ids and timings only.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, parseArgs, asList, loadQuestions, buildQuestion, fixedPrompt, sha256, runId, writeJson, pool, log, updateSummary, sleep } from './common.js';

const args = parseArgs(process.argv.slice(2));
const files = asList(args.questions);
if (!files.length) {
  console.error('usage: node eval/scripts/run_0a.js --questions <file.jsonl> [--questions ...] --run-id <id>');
  process.exit(2);
}
const RUN_ID = args['run-id'] || runId('0a-');
const OUT = path.join(REPO, 'eval', 'runs', '0a', RUN_ID);
const CONC = Number(args.concurrency || 4);
fs.mkdirSync(OUT, { recursive: true });

const { chatText, QWEN_MODEL } = await import(pathToFileURL(path.join(REPO, 'src', 'qwen.js')).href);
const { getCalls } = await import(pathToFileURL(path.join(REPO, 'src', 'calllog.js')).href);

async function one(q) {
  const outFile = path.join(OUT, `${q.id}.json`);
  if (fs.existsSync(outFile)) {
    log(q.id, 'skip (saved)');
    return;
  }
  const text = buildQuestion(q.question);
  const purpose = `eval-0a:${q.id}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    try {
      const answer = await chatText({ purpose, user: text, temperature: 0 });
      const ms = Date.now() - t0;
      let usage = null;
      try {
        const calls = getCalls({ sinceSeq: 0 }).filter((c) => c.purpose === purpose && c.ok);
        usage = calls.length ? calls[calls.length - 1].usage : null;
      } catch {}
      writeJson(outFile, { id: q.id, set: q.set, row: '0a', runId: RUN_ID, at: new Date().toISOString(), model: QWEN_MODEL, questionSha256: sha256(text), attempt, ms, usage, answer });
      updateSummary(path.join(OUT, 'summary.json'), { items: { [q.id]: { ok: true, set: q.set, ms, usage } } });
      log(q.id, 'ok', `${Math.round(ms / 1000)}s`);
      return;
    } catch (e) {
      lastErr = String(e?.message || e).slice(0, 300);
      log(q.id, 'fail', `attempt ${attempt}`, lastErr.replace(/\s+/g, ' ').slice(0, 120));
      if (attempt < 2) await sleep(10000);
    }
  }
  updateSummary(path.join(OUT, 'summary.json'), { items: { [q.id]: { ok: false, set: q.set, error: lastErr } } });
}

const questions = loadQuestions(files, { ids: args.ids ? String(args.ids).split(',') : null, limit: args.limit });
const t0 = Date.now();
updateSummary(path.join(OUT, 'summary.json'), {
  row: '0a', runId: RUN_ID, startedAt: new Date().toISOString(), model: QWEN_MODEL, system: null, temperature: 0,
  promptSha256: sha256(fixedPrompt()), questionFiles: files.map((f) => path.basename(f)), concurrency: CONC,
});
log(`run 0a ${RUN_ID}: ${questions.length} items, concurrency ${CONC}, model ${QWEN_MODEL}`);
await pool(questions, CONC, one);
const sum = updateSummary(path.join(OUT, 'summary.json'), { finishedAt: new Date().toISOString(), lastInvocationMs: Date.now() - t0 });
const vals = Object.values(sum.items || {});
log(`done: ok ${vals.filter((v) => v.ok).length}, failed ${vals.filter((v) => !v.ok).length}, ${Math.round((Date.now() - t0) / 1000)}s`);
