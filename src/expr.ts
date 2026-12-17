/**
 * Tiny arithmetic evaluator for numeric fields.
 *
 * Accepts plain numbers and expressions with + - * /, parentheses and unary
 * signs: "123+10", "2*(3+4)", "150/2", "-5", "12,5" (comma decimal).
 * Returns null for anything incomplete or invalid ("123+", "abc", "1/0").
 */
export function evalNumeric(text: string): number | null {
  if (typeof text !== 'string') return null;
  const src = text.trim().replace(/,/g, '.');
  if (!src || src.length > 120) return null;
  let i = 0;

  const skip = (): void => {
    while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  };

  const parsePrimary = (): number | null => {
    skip();
    if (src[i] === '(') {
      i++;
      const v = parseExpr();
      if (v === null) return null;
      skip();
      if (src[i] !== ')') return null;
      i++;
      return v;
    }
    const start = i;
    while (i < src.length && /[0-9.]/.test(src[i])) i++;
    if (i === start) return null;
    const raw = src.slice(start, i);
    if (!/^(\d+\.?\d*|\.\d+)$/.test(raw)) return null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  };

  const parseUnary = (): number | null => {
    skip();
    if (src[i] === '+' || src[i] === '-') {
      const neg = src[i] === '-';
      i++;
      const v = parseUnary();
      if (v === null) return null;
      return neg ? -v : v;
    }
    return parsePrimary();
  };

  const parseTerm = (): number | null => {
    let left = parseUnary();
    if (left === null) return null;
    for (;;) {
      skip();
      const c = src[i];
      if (c !== '*' && c !== '/') return left;
      i++;
      const right = parseUnary();
      if (right === null) return null;
      if (c === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left /= right;
      } else {
        left *= right;
      }
    }
  };

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    for (;;) {
      skip();
      const c = src[i];
      if (c !== '+' && c !== '-') return left;
      i++;
      const right = parseTerm();
      if (right === null) return null;
      left = c === '+' ? left + right : left - right;
    }
  }

  const result = parseExpr();
  if (result === null) return null;
  skip();
  if (i !== src.length) return null;
  return Number.isFinite(result) ? result : null;
}
