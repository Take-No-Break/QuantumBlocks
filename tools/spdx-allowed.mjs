// SPDX license expression check for tools/check-licenses.mjs (docs/SPEC.md §12).
//
// The expression is parsed as a tree (OR binds weaker than AND; parentheses group), and a leaf is
// allowed when its license id is on the allowlist. So "(MIT OR Apache-2.0) AND GPL-3.0-only" is
// NOT allowed: the GPL clause is mandatory. Fixed after the GPT review of Phases 0-2, which
// showed that the earlier token scan let any expression containing " OR " pass on one allowed id.

/**
 * Tokens of an SPDX expression: "(", ")", "AND", "OR", "WITH" and license ids.
 * license-checker marks guessed licenses with a trailing "*"; it is ignored.
 */
function tokenize(expression) {
  return String(expression)
    .replace(/\(/g, " ( ")
    .replace(/\)/g, " ) ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (/^(and|or|with)$/i.test(t) ? t.toUpperCase() : t.replace(/\*+$/, "")));
}

/**
 * Parses and evaluates the expression. Returns true when it can be satisfied with allowed licenses.
 * A malformed expression is not allowed.
 */
export function licenseAllowed(expression, allowed) {
  const tokens = tokenize(expression);
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];

  // orExpr := andExpr ("OR" andExpr)*
  function orExpr() {
    let value = andExpr();
    while (peek() === "OR") {
      next();
      const right = andExpr();
      value = value || right;
    }
    return value;
  }
  // andExpr := term ("AND" term)*
  function andExpr() {
    let value = term();
    while (peek() === "AND") {
      next();
      const right = term();
      value = value && right;
    }
    return value;
  }
  // term := "(" orExpr ")" | id ["WITH" exception]
  function term() {
    const token = next();
    if (token === undefined || token === ")" || token === "AND" || token === "OR" || token === "WITH") {
      throw new Error("malformed SPDX expression");
    }
    if (token === "(") {
      const value = orExpr();
      if (next() !== ")") throw new Error("malformed SPDX expression");
      return value;
    }
    // An exception ("WITH LLVM-exception") only adds permissions; the base license decides.
    if (peek() === "WITH") {
      next();
      const exception = next();
      if (exception === undefined || ["(", ")", "AND", "OR", "WITH"].includes(exception)) {
        throw new Error("malformed SPDX expression");
      }
    }
    return allowed.has(token);
  }

  if (tokens.length === 0) return false;
  try {
    const value = orExpr();
    return i === tokens.length && value;
  } catch {
    return false;
  }
}
