// Row A: AutoRAG as is. For each question: `autorag search --json "<situation + fixed request>"`,
// then `autorag evidence <session> --json`. None of our own code touches the answer.
//
// Usage:
//   node eval/scripts/run_A.js --questions <file.jsonl> [--questions <file2.jsonl>] --run-id <id>
//        [--concurrency 1] [--ids a,b] [--limit n] [--timeout-min 8]
// Resumable: items with <id>.json in the run directory are skipped. Failed items leave <id>.error.json
// and are retried on the next invocation. Prints ids, exit codes and timings only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { REPO, parseArgs, asList, loadQuestions, buildQuestion, fixedPrompt, sha256, runId, writeJson, pool, log, updateSummary, sleep } from './common.js';

const args = parseArgs(process.argv.slice(2));
const files = asList(args.questions);
if (!files.length) {
  console.error('usage: node eval/scripts/run_A.js --questions <file.jsonl> [--questions ...] --run-id <id>');
  process.exit(2);
}
const RUN_ID = args['run-id'] || runId('A-');
const OUT = path.join(REPO, 'eval', 'runs', 'A', RUN_ID);
const CONC = Number(args.concurrency || 1);
const TIMEOUT_MS = Number(args['timeout-min'] || 8) * 60000;
const CONFIG = process.env.AUTORAG_CONFIG || path.join(os.homedir(), 'refundshield-index-tei', 'config.qwen.json');
const CLI = path.join(REPO, 'node_modules', '@autorag', 'librarian', 'dist', 'cli', 'index.js');
fs.mkdirSync(OUT, { recursive: true });

function runCli(cliArgs, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [CLI, ...cliArgs], {
      cwd: REPO,
      env: { ...process.env, AUTORAG_CONFIG: CONFIG },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(e), ms: Date.now() - t0, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ms: Date.now() - t0, timedOut });
    });
  });
}

// stdout is NDJSON progress lines ({"type":"progress",...}) followed by one pretty-printed result object.
function tryParse(s) {
  try {
    return JSON.parse(s);
  } catch {}
  const starts = [];
  const NL = String.fromCharCode(10);
  const mark = NL + '{' + NL;
  if (s.startsWith('{' + NL)) starts.push(0);
  for (let i = s.indexOf(mark); i >= 0; i = s.indexOf(mark, i + 1)) starts.push(i + 1);
  for (const i of starts.reverse()) {
    try {
      return JSON.parse(s.slice(i));
    } catch {}
  }
  return null;
}

function findSession(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of ['sessionId', 'session_id', 'session']) {
    const v = obj[k];
    if (typeof v === 'string' && v) return v;
    if (v && typeof v === 'object' && typeof v.id === 'string') return v.id;
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const s = findSession(v);
      if (s) return s;
    }
  }
  return null;
}

// `autorag search --json` does not print the session id. The workspace run log (read-only for us) records
// { event: 'search_started', timestamp, sessionId, queryLength } per search: match on query length and start time.
function sessionFromLog(queryLength, startMs) {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    const logFile = path.join(c.workspacePath || path.dirname(CONFIG), 'logs', 'runs.jsonl');
    const cands = [];
    for (const line of fs.readFileSync(logFile, 'utf8').split(String.fromCharCode(10))) {
      if (!line.includes('search_started')) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      const dt = Date.parse(j.timestamp) - startMs;
      if (j.event === 'search_started' && j.queryLength === queryLength && dt >= -5000 && dt <= 120000) cands.push(j.sessionId);
    }
    return cands.length === 1 ? cands[0] : null; // ambiguous or missing: no evidence call
  } catch {
    return null;
  }
}

const evidenceOk = (ev) => !!ev && ev.exitCode === 0 && !ev.stdout.slice(0, 200).includes('"ok": false');
async function fetchEvidence(sessionId) {
  let out = null;
  for (let e = 1; e <= 2 && !evidenceOk(out); e++) {
    const ev = await runCli(['evidence', sessionId, '--json'], 180000);
    out = { exitCode: ev.code, ms: ev.ms, stdout: ev.stdout, stderrTail: ev.stderr.slice(-2000) };
  }
  return out;
}

function configFacts() {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    return {
      configPath: CONFIG,
      chatModel: c.model?.id ?? null,
      decisionBackend: c.jev?.backend ?? null,
      decisionModel: c.jev?.sllm?.model?.id ?? null,
      webSearch: c.webSearch ?? null,
      queryDecomposition: c.queryDecomposition ?? null,
      embedder: c.minSync?.embedder?.id ?? null,
      sparse: c.minSync?.sparse?.id ?? null,
    };
  } catch (e) {
    return { configPath: CONFIG, error: String(e.message || e) };
  }
}

async function one(q) {
  const outFile = path.join(OUT, `${q.id}.json`);
  const errFile = path.join(OUT, `${q.id}.error.json`);
  if (fs.existsSync(outFile)) {
    log(q.id, 'skip (saved)');
    return;
  }
  const text = buildQuestion(q.question);
  let last = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const startMs = Date.now();
    const s = await runCli(['search', '--json', text], TIMEOUT_MS);
    const parsed = tryParse(s.stdout);
    last = { attempt, code: s.code, ms: s.ms, timedOut: s.timedOut, parsed: !!parsed };
    if (s.code === 0 && parsed) {
      const sessionId = findSession(parsed) || sessionFromLog(text.length, startMs);
      const evid = sessionId ? await fetchEvidence(sessionId) : null;
      const rec = {
        id: q.id,
        set: q.set,
        row: 'A',
        runId: RUN_ID,
        at: new Date().toISOString(),
        startedAt: new Date(startMs).toISOString(),
        questionSha256: sha256(text),
        attempt,
        search: { exitCode: s.code, ms: s.ms, stdout: s.stdout, stderrTail: s.stderr.slice(-2000) },
        sessionId,
        sessionIdFrom: sessionId ? 'workspace logs/runs.jsonl (queryLength + start time)' : null,
        evidence: evid,
      };
      writeJson(outFile, rec);
      if (fs.existsSync(errFile)) fs.unlinkSync(errFile);
      updateSummary(path.join(OUT, 'summary.json'), { items: { [q.id]: { ok: true, set: q.set, attempt, searchMs: s.ms, evidenceMs: evid?.ms ?? null, evidenceExit: evid?.exitCode ?? null } } });
      log(q.id, 'ok', `search ${Math.round(s.ms / 1000)}s`, `evidence ${evid ? evid.exitCode : 'none'}`, `attempt ${attempt}`);
      return;
    }
    log(q.id, 'fail', `exit ${s.code}`, s.timedOut ? 'timeout' : '', `${Math.round(s.ms / 1000)}s`, `attempt ${attempt}`);
    writeJson(errFile, { id: q.id, set: q.set, at: new Date().toISOString(), ...last, stdoutTail: s.stdout.slice(-4000), stderrTail: s.stderr.slice(-4000) });
    if (attempt < 2) await sleep(15000);
  }
  updateSummary(path.join(OUT, 'summary.json'), { items: { [q.id]: { ok: false, set: q.set, ...last } } });
}

const questions = loadQuestions(files, { ids: args.ids ? String(args.ids).split(',') : null, limit: args.limit });

// --evidence-only: add evidence to items already saved without it (does not touch summary.json, safe while a run is live)
if (args['evidence-only']) {
  let added = 0;
  for (const q of questions) {
    const f = path.join(OUT, `${q.id}.json`);
    if (!fs.existsSync(f)) continue;
    const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (evidenceOk(rec.evidence)) continue;
    const startMs = rec.startedAt ? Date.parse(rec.startedAt) : Date.parse(rec.at) - rec.search.ms;
    const sessionId = rec.sessionId || sessionFromLog(buildQuestion(q.question).length, startMs);
    if (!sessionId) {
      log(q.id, 'no session match');
      continue;
    }
    rec.sessionId = sessionId;
    rec.sessionIdFrom = 'workspace logs/runs.jsonl (queryLength + start time)';
    rec.evidence = await fetchEvidence(sessionId);
    writeJson(f, rec);
    added++;
    log(q.id, 'evidence', rec.evidence.exitCode);
  }
  log(`evidence-only done: ${added} added`);
  process.exit(0);
}
const t0 = Date.now();
updateSummary(path.join(OUT, 'summary.json'), {
  row: 'A',
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  pid: process.pid,
  cli: 'autorag search --json "<situation + fixed request>" ; autorag evidence <session> --json',
  librarianVersion: JSON.parse(fs.readFileSync(path.join(REPO, 'node_modules', '@autorag', 'librarian', 'package.json'), 'utf8')).version,
  config: configFacts(),
  promptSha256: sha256(fixedPrompt()),
  questionFiles: files.map((f) => path.basename(f)),
  concurrency: CONC,
  timeoutMs: TIMEOUT_MS,
});
log(`run A ${RUN_ID}: ${questions.length} items, concurrency ${CONC}`);
await pool(questions, CONC, one);
const sum = updateSummary(path.join(OUT, 'summary.json'), { finishedAt: new Date().toISOString(), lastInvocationMs: Date.now() - t0 });
const vals = Object.values(sum.items || {});
log(`done: ok ${vals.filter((v) => v.ok).length}, failed ${vals.filter((v) => !v.ok).length}, ${Math.round((Date.now() - t0) / 1000)}s`);
