// Save a finished case through AutoRAGLite.recordReport(). No model call.
// The report goes to a memory file under the repository's runs/ folder: the index folder is a read-only input.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AutoRAGLite, resolveConfigReadOnly } from '@autorag/librarian';
import { logCall } from './calllog.js';
import { dataDir } from './corpus.js';
import { autoragConfigPath } from './retrieve.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DISCLAIMER = '권고 기준 적용 결과이며 법률 자문이 아님';

export function reportMemoryPath() {
  return process.env.AUTORAG_REPORT_MEMORY || path.join(ROOT, 'runs', 'autorag-reports.json');
}

let reportLite = null;
function getReportLite() {
  if (!reportLite) {
    process.env.AUTORAG_CONFIG = autoragConfigPath();
    const config = resolveConfigReadOnly({ flags: {}, cwd: ROOT });
    const memoryPath = reportMemoryPath();
    fs.mkdirSync(path.dirname(memoryPath), { recursive: true });
    config.memoryPath = memoryPath;
    reportLite = new AutoRAGLite(config);
  }
  return reportLite;
}

const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;

function answerText(result) {
  const parts = [`상태: ${result.status ?? '미정'}`];
  if (result.statusReason) parts.push(String(result.statusReason));
  if (result.editionNotice?.label) parts.push(result.editionNotice.label);
  const s = result.settlement;
  if (s && s.amount != null && !s.withheld) {
    parts.push(`기준 환급액(공정위 고시 기준): ${won(s.amount)}${s.formulaText ? ` = ${s.formulaText}` : ''}`);
  } else if (s?.withheld) {
    parts.push(`금액 보류: ${s.withheldReason || '출처가 확인되지 않은 숫자가 있음'}`);
  }
  for (const es of result.editionSettlements || []) {
    if (es?.settlement?.amount != null) parts.push(`${es.noticeNo}(시행 ${es.effectiveDate}) 기준: ${won(es.settlement.amount)}`);
  }
  parts.push(result.disclaimer || DISCLAIMER);
  return parts.join('\n');
}

/** CaseResult -> AutoRAGResultsDetails (results and mapping are one to one by number). */
export function toReportDetails(result) {
  const base = dataDir();
  const results = [];
  const mapping = [];
  const seen = new Set();
  const add = (row, title, summary) => {
    if (!row?.relPath || !Number.isInteger(row.line) || !row.text) return;
    const key = `${row.relPath}#${row.line}`;
    if (seen.has(key)) return;
    seen.add(key);
    const number = results.length + 1;
    const text = String(row.text);
    results.push({
      number,
      title: `${title || row.title || row.relPath} (${row.relPath} ${row.line}번째 줄)`,
      summary: String(summary || '').slice(0, 500),
      evidence: [{ excerpt: text, lineNumber: row.line, lineEnd: row.line }],
      confidence: 1,
    });
    const source = path.join(base, ...row.relPath.split('/'));
    mapping.push({
      number,
      source,
      method: 'refund-shield-source-check',
      content: text,
      // required at runtime although typed optional
      evidenceRefs: [{ method: 'refund-shield-source-check', source, excerpt: text, content: text, lineNumber: row.line, lineEnd: row.line }],
    });
  };
  for (const r of result.rows || []) {
    add(r, r.title, [r.badge, r.verdict, r.noticeNo, r.effectiveDate ? `시행 ${r.effectiveDate}` : '', r.reason].filter(Boolean).join(' · '));
  }
  for (const lc of result.lawChecks || []) {
    for (const r of lc.rows || []) add(r, r.title || lc.item, `${lc.item}: ${lc.result}${lc.reason ? ` · ${lc.reason}` : ''}`);
  }
  for (const es of result.editionSettlements || []) {
    if (es?.row) add(es.row, es.noticeNo, `${es.noticeNo || ''} 시행 ${es.effectiveDate || ''}`);
  }
  return { answer: answerText(result), results, mapping, warnings: [] };
}

/** -> { ok, where }. Never throws: saving is the last step and must not fail the case. */
export async function saveReport(result) {
  const t0 = performance.now();
  try {
    if (!result || typeof result !== 'object') throw new Error('saveReport: no result');
    const details = toReportDetails(result);
    const query = String(result.situation || result.id || 'refund-shield case').slice(0, 2000);
    const resp = getReportLite().recordReport(query, details);
    const where = `${path.relative(ROOT, reportMemoryPath()).split(path.sep).join('/')}#${resp.sessionId}`;
    logCall({
      kind: 'autorag-report', model: null, purpose: 'recordReport', ms: performance.now() - t0, ok: true,
      meta: { caseId: result.id ?? null, sessionId: resp.sessionId, results: details.results.length, where },
    });
    return { ok: true, where, sessionId: resp.sessionId, results: details.results.length };
  } catch (e) {
    logCall({ kind: 'autorag-report', model: null, purpose: 'recordReport', ms: performance.now() - t0, ok: false, error: e, meta: { caseId: result?.id ?? null } });
    return { ok: false, where: null, error: String(e?.message || e).slice(0, 300) };
  }
}
