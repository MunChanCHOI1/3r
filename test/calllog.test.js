// Secret masking in the call log. Uses fake key values set inside this process only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FAKE_DASH = 'fake-dashscope-key-0123456789';
const FAKE_GEM = 'FAKEgeminiKEY_abcdefgh';
process.env.DASHSCOPE_API_KEY = FAKE_DASH;
process.env.GEMINI_API_KEY = FAKE_GEM;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calllog-test-'));
const logFile = path.join(tmp, 'calls.jsonl');
process.env.CALLLOG_FILE = logFile;

const { logCall, getCalls, onCall } = await import('../src/calllog.js');

test('secrets are masked in the stored record, the listener payload and the log file', () => {
  const heard = [];
  const off = onCall((r) => heard.push(r));
  const err = new Error(`401 from upstream, key=${FAKE_DASH}, header Authorization: Bearer abc.DEF-123_xyz`);
  const meta = {
    query: `환불 문의 ${FAKE_DASH} 그리고 ${FAKE_GEM}`,
    nested: { list: ['ok', `token sk-abcdefghij0123456789 here`, { deep: `Bearer zzzzYYYY1111` }], n: 3, flag: true },
    headers: { Authorization: `Bearer ${FAKE_DASH}`, 'x-api-key': FAKE_GEM, accept: 'application/json' },
    apiKey: FAKE_DASH,
    api_key: FAKE_GEM,
    cause: new Error(`inner ${FAKE_GEM}`),
  };
  meta.self = meta; // a cycle must not break logging
  const rec = logCall({ kind: 'qwen', model: 'm', purpose: `p ${FAKE_DASH}`, ms: 12.4, ok: false, usage: { prompt_tokens: 5, total_tokens: 9 }, error: err, meta });
  off();

  const stored = getCalls({ sinceSeq: rec.seq - 1 })[0];
  const fileText = fs.readFileSync(logFile, 'utf8');
  const fileRec = JSON.parse(fileText.trim().split('\n').pop());
  for (const [where, text] of [['returned', JSON.stringify(rec)], ['stored', JSON.stringify(stored)], ['listener', JSON.stringify(heard[0])], ['file', fileText]]) {
    assert.ok(!text.includes(FAKE_DASH), `${where}: dashscope key value leaked`);
    assert.ok(!text.includes(FAKE_GEM), `${where}: gemini key value leaked`);
    assert.ok(!/Bearer\s+[A-Za-z0-9]/.test(text), `${where}: bearer token leaked`);
    assert.ok(!/sk-[A-Za-z0-9]{8,}/.test(text), `${where}: sk- token leaked`);
    assert.ok(!/authorization"|api[-_]?key"/i.test(text), `${where}: secret-named key kept`);
    assert.ok(text.includes('[redacted]'), `${where}: no redaction marker`);
  }
  assert.equal(heard.length, 1);
  assert.equal(fileRec.seq, rec.seq);
  // non-secret content survives
  assert.equal(rec.meta.query, '환불 문의 [redacted] 그리고 [redacted]');
  assert.equal(rec.meta.nested.n, 3);
  assert.equal(rec.meta.nested.flag, true);
  assert.equal(rec.meta.nested.list[0], 'ok');
  assert.equal(rec.meta.headers.accept, 'application/json');
  assert.deepEqual(rec.usage, { prompt_tokens: 5, total_tokens: 9 });
  assert.equal(rec.ms, 12);
  assert.equal(rec.ok, false);
  assert.equal(typeof rec.error, 'string');
  assert.ok(rec.error.startsWith('401 from upstream'));
  assert.equal(rec.purpose, 'p [redacted]');
  // the caller's object is not mutated
  assert.equal(meta.apiKey, FAKE_DASH);
});

test('plain records keep their shape', () => {
  const rec = logCall({ kind: 'autorag-lite', model: 'x', purpose: 'retrieve', ms: 3, meta: { query: '헬스장 환불', topK: 10 } });
  assert.deepEqual(Object.keys(rec), ['seq', 'at', 'kind', 'model', 'purpose', 'ms', 'ok', 'usage', 'error', 'meta']);
  assert.deepEqual(rec.meta, { query: '헬스장 환불', topK: 10 });
  assert.equal(rec.usage, null);
  assert.equal(rec.error, null);
  assert.equal(logCall({ kind: 'qwen' }).meta, null);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
