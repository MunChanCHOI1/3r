#!/usr/bin/env node
// node src/cli.js "<상황문>" | --file <path> [--out <path>] [--summary] [--quiet] [--my-data]
import fs from 'node:fs';
import path from 'node:path';
import { runCase } from './pipeline.js';

const srcText = (x) => (!x ? '?' : x.type === 'evidence' ? `내 자료 ${x.relPath || x.docName}:${x.line}` : x.type === 'derived' && x.evidence?.length ? `derived(${x.from}) from ${x.evidence.map((e) => `${e.relPath || e.docName}:${e.line}`).join(', ')}` : `${x.type}${x.line ? ':' + x.line : ''}`);

function summarize(r) {
  const s = r.settlement;
  return {
    id: r.id,
    ms: r.ms,
    timings: r.timings,
    status: r.status,
    statusReason: r.statusReason,
    editionNotice: r.editionNotice,
    rows: r.rows.map((x) => `${x.relPath}:${x.line} [${x.badge}/${x.verdict}/${x.role}]`),
    settlement: s && { frame: s.frame, formulaText: s.formulaText, amountLabel: s.amountLabel, amount: s.amount, amountAlt: s.amountAlt, vendorOffer: s.vendorOffer, difference: s.difference, withheld: s.withheld, withheldReason: s.withheldReason, inputs: s.inputs.map((i) => `${i.name}=${i.value} <${srcText(i.source)}>`) },
    editionSettlements: r.editionSettlements.map((e) => ({ edition: e.edition, noticeNo: e.noticeNo, row: e.row && `${e.row.relPath}:${e.row.line}`, amountLabel: e.settlement?.amountLabel, amount: e.settlement?.amount ?? null, formula: e.settlement?.formulaText, withheldReason: e.settlement?.withheldReason, inputs: (e.settlement?.inputs || []).map((i) => `${i.name}=${i.value} <${srcText(i.source)}>`) })),
    evidence: r.evidence && { note: r.evidence.note, ms: r.evidence.ms, failedCount: r.evidence.failedCount, dropped: r.evidence.dropped, found: r.evidence.found.map((f) => `${f.relPath}:${f.line}`), facts: r.evidence.facts.map((f) => `${f.field}=${f.value} <${f.source.relPath}:${f.source.line}>`), conflicts: r.evidence.conflicts },
    sideBySide: r.sideBySide && {
      current: r.sideBySide.current.rows.map((x) => `${x.line}${x.isMine ? '*mine' : ''}${x.isNextBoundary ? '*next' : ''}`),
      previous: r.sideBySide.previous?.rows.map((x) => `${x.line}${x.isMine ? '*mine' : ''}${x.isNextBoundary ? '*next' : ''}`) ?? null,
      nextBoundary: r.sideBySide.nextBoundary,
    },
    lawChecks: r.lawChecks.map((l) => `${l.item}: ${l.result} (${l.rows.map((x) => x.relPath.split('/').pop() + ':' + x.line).join(', ')})`),
    scenarios: r.scenarios.map((x) => ({ label: x.label, condition: x.condition, amount: x.settlement?.amount ?? null })),
    toConfirm: r.toConfirm,
    discarded: r.discarded,
    message: r.message,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let situation = null;
  let out = null;
  let summary = false;
  let quiet = false;
  let useMyData = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--file') situation = fs.readFileSync(args[++i], 'utf8');
    else if (a === '--out') out = args[++i];
    else if (a === '--summary') summary = true;
    else if (a === '--quiet') quiet = true;
    else if (a === '--my-data') useMyData = true;
    else if (a === '--help' || a === '-h') {
      console.log('usage: node src/cli.js "<상황문>" | --file <path> [--out <path>] [--summary] [--quiet] [--my-data]');
      return 0;
    } else if (situation == null) situation = a;
  }
  if (!situation || !situation.trim()) {
    console.error('usage: node src/cli.js "<상황문>" | --file <path> [--out <path>] [--summary] [--quiet] [--my-data]');
    return 2;
  }
  const result = await runCase(situation.replace(/^﻿/, ''), {
    useMyData,
    onMyDataProgress: quiet ? undefined : (p) => console.error(`[mydata] ${String(p.text).slice(0, 160)}`),
    onStep: quiet ? undefined : (e) => e.state !== 'start' && console.error(`[${e.step}] ${e.state} ${e.ms ?? ''}ms ${e.summary ?? ''}`),
  });
  const json = JSON.stringify(result, null, 2);
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, json, 'utf8');
  }
  console.log(summary ? JSON.stringify(summarize(result), null, 2) : json);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`error: ${e?.message || e}`);
    process.exit(1);
  },
);
