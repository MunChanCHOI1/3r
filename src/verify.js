// Post-hoc source check in code. A citation survives only if its text is found in that file at the
// stated line ±1; a number enters a formula only if it literally appears in its cited line or is user input.
import * as corpusApi from './corpus.js';
import { parseRatio, ratioInText } from './settle.js';

/** deps are injectable for tests: { getLine, locateQuote, findQuote, findQuoteUnique, numbersInLine } */
export function makeVerifier(deps = corpusApi) {
  const discarded = { quotes: 0, numbers: 0, notes: [] };
  const note = (s) => {
    if (discarded.notes.length < 30) discarded.notes.push(s);
  };

  /** -> { ok, relPath, line, text } ; drops and counts on failure */
  function quote({ relPath, line, quote: q }, { count = true, what = '인용' } = {}) {
    const n = Number.isInteger(line) ? line : parseInt(line, 10);
    const fail = (why) => {
      if (count) {
        discarded.quotes += 1;
        note(`${what} 버림: ${relPath ?? '?'}:${Number.isInteger(n) ? n : '?'} (${why})`);
      }
      return { ok: false, relPath, line: Number.isInteger(n) ? n : null, text: null };
    };
    if (!relPath || !Number.isInteger(n)) return fail('파일·줄 번호 없음');
    if (deps.getLine(relPath, n) == null) return fail('그 줄이 파일에 없음');
    if (!q || String(q).trim().length < 2) return fail('인용 문장 없음');
    let at = deps.locateQuote(relPath, String(q), n, 1);
    if (at == null) {
      // wrong line number, right text: accepted only when the quote is in exactly one line of that file.
      // The line is then the one the text is in (the model's number is dropped and the change is noted).
      const moved = deps.findQuoteUnique ? deps.findQuoteUnique(relPath, String(q)) : null;
      if (moved == null) return fail(`인용 문장이 그 줄 ±1줄에 없고, 파일 안 한 줄로 특정되지도 않음: "${String(q).slice(0, 60)}"`);
      discarded.relocated = (discarded.relocated || 0) + 1;
      note(`${what} 줄 번호 고침: ${relPath}:${n} → ${moved} (인용 문장이 이 파일의 ${moved}번째 줄 한 곳에만 있음)`);
      at = moved;
    }
    return { ok: true, relPath, line: at, text: deps.getLine(relPath, at), relocatedFrom: at !== n && Math.abs(at - n) > 1 ? n : null };
  }

  /** A line reference without a quote (e.g. a bracket row): the line must exist. */
  function lineExists(relPath, line) {
    return !!relPath && Number.isInteger(line) && deps.getLine(relPath, line) != null;
  }

  /** ratio ("40%", "1/10", "100분의 90") literally in relPath:line -> source object | null */
  function ratio(value, relPath, line, { count = true, what = '비율' } = {}) {
    const r = parseRatio(value);
    const text = lineExists(relPath, line) ? deps.getLine(relPath, line) : null;
    const tokens = text != null && deps.numbersInLine ? deps.numbersInLine(relPath, line) : [];
    if (r && text != null && ratioInText(r, text, tokens)) return { type: 'line', relPath, line };
    if (count) {
      discarded.numbers += 1;
      note(`${what} 버림: ${value ?? '?'} 가 ${relPath ?? '?'}:${line ?? '?'} 에 없음`);
    }
    return null;
  }

  /** plain integers (day bounds etc.) literally in the line */
  function integers(values, relPath, line, { count = true, what = '숫자' } = {}) {
    if (!lineExists(relPath, line)) {
      if (count) {
        discarded.numbers += 1;
        note(`${what} 버림: ${relPath ?? '?'}:${line ?? '?'} 줄 없음`);
      }
      return false;
    }
    const tokens = deps.numbersInLine(relPath, line);
    for (const v of values) {
      if (v == null) continue;
      if (!tokens.includes(String(v))) {
        if (count) {
          discarded.numbers += 1;
          note(`${what} 버림: ${v} 가 ${relPath}:${line} 에 없음`);
        }
        return false;
      }
    }
    return true;
  }

  return { quote, lineExists, ratio, integers, discarded, note };
}

/**
 * Numbers the user wrote: digits as written ("1,200,000", "365") and Korean unit forms
 * ("120만 원", "1천2백만원", "3만 5천원", "1억 2천만 원"). Returns a Set of integers.
 */
export function userNumbers(text) {
  const s = String(text ?? '').normalize('NFKC');
  const out = new Set();
  const plain = /\d+(?:,\d{3})+|\d+/g;
  let m;
  while ((m = plain.exec(s))) out.add(Number(m[0].replace(/,/g, '')));
  // unit forms: sequences like "1억 2,000만 5천"
  const unit = /((?:\d[\d,]*(?:\.\d+)?\s*(?:억|만|천|백)\s*(?:만|억)?\s*)+)(\d[\d,]*)?/g;
  while ((m = unit.exec(s))) {
    let total = 0;
    let ok = true;
    const partRe = /(\d[\d,]*(?:\.\d+)?)?\s*(억|만|천|백)/g;
    let p;
    let sub = 0; // 천/백 accumulate under 만/억
    while ((p = partRe.exec(m[1]))) {
      const v = p[1] == null ? 0 : Number(p[1].replace(/,/g, ''));
      if (p[1] == null && (p[2] === '천' || p[2] === '백')) continue;
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      if (p[2] === '억') {
        total += (sub + v) * 100000000;
        sub = 0;
      } else if (p[2] === '만') {
        total += (sub + v) * 10000;
        sub = 0;
      } else if (p[2] === '천') sub += v * 1000;
      else sub += v * 100;
    }
    if (!ok) continue;
    total += sub;
    if (m[2]) {
      const tail = Number(m[2].replace(/,/g, ''));
      // "3만 5000원" -> 35,000
      if (tail < 10000) out.add(Math.round(total + tail));
    }
    out.add(Math.round(total));
  }
  return out;
}

/** Is `value` something the user gave (in the text, or one of the structured values)? */
export function isUserNumber(value, situation, structuredValues = []) {
  if (!Number.isInteger(value)) return false;
  if (structuredValues.includes(value)) return true;
  return userNumbers(situation).has(value);
}
