/* Calculus engine: an antiderivative with the working, and numerical integration with its partition shown.
   No DOM; runs in Node for the tests. Rules: standard forms and the power rule, sums and constant multiples,
   u-substitution, integration by parts, partial fractions and trigonometric integrals.
   Every answer is checked by differentiating it numerically at sample points: an integral the rules cannot
   do says so, instead of returning something wrong. */
(function(root){
'use strict';
const NODE = typeof module !== 'undefined' && module.exports;
const math = NODE ? require('../vendor/math.js') : root.math;
const CI = {};

/* ---------- nodes ---------- */
const K = x => new math.ConstantNode(x);
const SY = s => new math.SymbolNode(s);
const add = (...a) => a.length === 1 ? a[0] : new math.OperatorNode('+', 'add', a);
const mul = (...a) => a.length === 1 ? a[0] : new math.OperatorNode('*', 'multiply', a);
const div = (a, b) => new math.OperatorNode('/', 'divide', [a, b]);
const pow = (a, b) => new math.OperatorNode('^', 'pow', [a, b]);
const neg = a => new math.OperatorNode('-', 'unaryMinus', [a]);
const sub = (a, b) => new math.OperatorNode('-', 'subtract', [a, b]);
const fn = (name, ...a) => new math.FunctionNode(SY(name), a);
const abs = a => fn('abs', a);
// a number written into a node, as a plain constant
const numOf = n => {
  if (!n) return null;
  if (n.type === 'ConstantNode' && typeof n.value === 'number') return n.value;
  if (n.type === 'OperatorNode' && n.fn === 'unaryMinus'){ const x = numOf(n.args[0]); return x == null ? null : -x; }
  if (n.type === 'ParenthesisNode') return numOf(n.content);
  if (n.type === 'OperatorNode' && n.fn === 'divide'){ const a = numOf(n.args[0]), b = numOf(n.args[1]); return a != null && b ? a / b : null; }
  return null;
};
const simp = n => { try { return math.simplify(n); } catch (e){ return n; } };
const hasV = (n, v) => { let f = false; try { n.traverse((q, p, par) => { if (q.type === 'SymbolNode' && q.name === v && !(par && par.type === 'FunctionNode' && p === 'fn')) f = true; }); } catch (e){ f = String(n).includes(v); } return f; };
// tidy the tree for reading: fractions instead of decimals, a minus in front instead of a negative factor
function norm(n){
  const v = numOf(n);
  if (v != null && !Number.isInteger(v)){ const r = rat(v); if (r && Math.abs(r[1]) < 1000) return div(K(r[0]), K(r[1])); }
  if (n.type === 'OperatorNode'){
    if (n.fn === 'multiply'){ let A = n.args.map(norm).filter(a => numOf(a) !== 1);
      if (!A.length) return K(1);
      const isNeg = a => (numOf(a) != null && numOf(a) < 0) || (a.type === 'OperatorNode' && a.fn === 'unaryMinus');
      const negs = A.filter(isNeg);
      if (negs.length){ const rest = A.map(a => numOf(a) != null && numOf(a) < 0 ? KN(-numOf(a)) : (a.type === 'OperatorNode' && a.fn === 'unaryMinus') ? a.args[0] : a).filter(a => numOf(a) !== 1);
        const m = rest.length === 0 ? K(1) : rest.length === 1 ? rest[0] : mul(...rest);
        return negs.length % 2 ? neg(m) : m; }
      return mul(...A); }
    if (n.fn === 'divide'){ const A = norm(n.args[0]), B = norm(n.args[1]), vb = numOf(B);
      if (vb === 1) return A;
      if (vb != null && vb < 0) return neg(div(A, KN(-vb)));
      if (numOf(A) === 1 && vb != null && vb !== 1) return div(K(1), B);
      return div(A, B); }
    if (n.fn === 'add' || n.fn === 'subtract'){ const A = norm(n.args[0]), B = norm(n.args[1]), vb = numOf(B);
      if (n.fn === 'add' && vb != null && vb < 0) return sub(A, KN(-vb));
      if (n.fn === 'add' && stripNeg(B) !== B) return sub(A, stripNeg(B));
      if (n.fn === 'add' && numOf(A) === 0) return B;
      if (n.fn === 'subtract' && numOf(B) === 0) return A;
      if (n.fn === 'subtract' && stripNeg(B) !== B) return add(A, stripNeg(B));
      return new math.OperatorNode(n.fn === 'add' ? '+' : '-', n.fn, [A, B]); }
    if (n.fn === 'unaryMinus') return neg(norm(n.args[0]));
    if (n.fn === 'pow') return pow(norm(n.args[0]), norm(n.args[1]));
  }
  if (n.type === 'FunctionNode'){ const A = n.args.map(norm);
    if (A.length === 1 && A[0].type === 'OperatorNode' && A[0].fn === 'unaryMinus'){ if (n.name === 'cos') return fn('cos', A[0].args[0]); if (n.name === 'sin') return neg(fn('sin', A[0].args[0])); }
    return new math.FunctionNode(SY(n.name), A); }
  return n;
}
const stripNeg = x => {
  if (x.type === 'OperatorNode' && x.fn === 'unaryMinus') return x.args[0];
  if (x.type === 'OperatorNode' && x.fn === 'divide'){ const t = stripNeg(x.args[0]); if (t !== x.args[0]) return div(t, x.args[1]); }
  if (x.type === 'OperatorNode' && x.fn === 'multiply'){ const i = x.args.findIndex(a => numOf(a) != null && numOf(a) < 0); if (i >= 0){ const A = x.args.map((a, k) => k === i ? KN(-numOf(a)) : a).filter(a => numOf(a) !== 1); return A.length === 0 ? K(1) : A.length === 1 ? A[0] : mul(...A); } }
  return x;
};
const show = n0 => {
  let n = n0; try { n = norm(n0); } catch (e){ n = n0; }
  let s; try { s = n.toString(); } catch (e){ s = String(n); }
  s = s.replace(/\bexp\(/g, 'e^(');
  return s.replace(/\s*\^\s*/g, '^').replace(/\s*\*\s*/g, '·').replace(/\s*\/\s*/g, '/').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
    .replace(/(\d)\s+([a-zA-Z(])/g, '$1$2').replace(/\s*([+−])\s*/g, ' $1 ').replace(/·/g, '·').replace(/\s+/g, ' ').trim();
};
const showF = n => show(n).replace(/·/g, '*').replace(/−/g, '-');           // the same, in the form the calculator accepts
// rename a one-argument function everywhere, also inside itself: ln(ln(x))
const rename = (n, a, b) => n.type === 'FunctionNode' ? new math.FunctionNode(SY(n.name === a && n.args.length === 1 ? b : n.name), n.args.map(q => rename(q, a, b))) : n.map(q => rename(q, a, b));
const natLog = n => { try { return rename(n, 'ln', 'log'); } catch (e){ return n; } };
const evalu = (n, v, x, scope) => {
  try {
    const s = new Map(scope || []);
    if (v) s.set(v, x);
    const y = natLog(n).compile().evaluate(s);
    if (typeof y === 'number') return y;
    if (y && typeof y.re === 'number' && Math.abs(y.im) < 1e-12) return y.re;
    return NaN;
  } catch (e){ return NaN; }
};
CI.show = show; CI.showF = showF; CI.eval = (n, v, x) => evalu(n, v, x);
/* The typed expression, in the terms the rules below use: log(x) is base 10 as in the calculator, so it becomes ln(x)/ln(10);
   exp(x) becomes e^x; a variable the person gave a value to becomes that value. */
const parse = (s, v) => {
  s = String(s).replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/π/g, 'pi').replace(/√/g, 'sqrt');
  if (!s.trim()) fail('Enter a function of ' + (v || 'x') + ', for example x*e^x.');
  const scope = root.EC && root.EC.scope, n = math.parse(s);
  n.traverse(q => { if (!['OperatorNode', 'FunctionNode', 'SymbolNode', 'ParenthesisNode'].includes(q.type) && !(q.type === 'ConstantNode' && typeof q.value === 'number') || q.type === 'OperatorNode' && !['add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus'].includes(q.fn)) fail('Write one function of x here, such as x^2*sin(x), without “=”, a comparison or text.'); });
  const go = q => {
    if (q.type === 'SymbolNode' && q.name !== v && q.name !== 'e' && q.name !== 'pi' && scope && typeof scope.get(q.name) === 'number') return K(scope.get(q.name));
    if (q.type !== 'FunctionNode') return q.map(go);
    const A = q.args.map(go);
    if (q.name === 'log10' || q.name === 'log') return div(fn('ln', A[0]), fn('ln', A[1] || K(10)));
    if (q.name === 'log2') return div(fn('ln', A[0]), fn('ln', K(2)));
    if (q.name === 'exp') return pow(SY('e'), new math.ParenthesisNode(A[0]));
    return new math.FunctionNode(SY(q.name), A);
  };
  return go(n);
};
// the derivative; math.js writes the natural log as log, here it is always ln
const deriv = (n, v) => rename(simp(math.derivative(natLog(n), v)), 'log', 'ln');
// replace every occurrence of node `from` by `to`
const subst = (n, from, to) => { const key = show(from); try { return n.transform(q => show(q) === key ? to : q); } catch (e){ return n; } };
const clean = n => { try { return simp(expand(n)); } catch (e){ return n; } };

/* ---------- polynomials in v: coefficients lowest first ---------- */
const trim = c => { let k = c.length - 1; while (k > 0 && Math.abs(c[k]) < 1e-13) k--; return c.slice(0, k + 1); };
const pdeg = c => trim(c).length - 1;
const pEval = (c, x) => c.reduce((s, a, i) => s + a * Math.pow(x, i), 0);
const pMul = (a, b) => { const r = new Array(a.length + b.length - 1).fill(0); a.forEach((x, i) => b.forEach((y, j) => { r[i + j] += x * y; })); return trim(r); };
const pAdd = (a, b, s = 1) => { const r = []; for (let i = 0; i < Math.max(a.length, b.length); i++) r[i] = (a[i] || 0) + s * (b[i] || 0); return trim(r); };
function pDiv(a, b){ // returns [quotient, remainder]
  a = trim(a); b = trim(b); if (pdeg(b) < 0 || Math.abs(b[pdeg(b)]) < 1e-14) throw new Error('Division by a zero polynomial.');
  const q = new Array(Math.max(1, a.length - b.length + 1)).fill(0); let r = a.slice(); const db = pdeg(b), lb = b[db];
  while (pdeg(r) >= db && pdeg(r) >= 0){ const k = pdeg(r) - db, c = r[pdeg(r)] / lb; q[k] = c; for (let i = 0; i <= db; i++) r[k + i] -= c * b[i]; r = trim(r); if (pdeg(r) === 0 && Math.abs(r[0]) < 1e-13){ r = [0]; break; } }
  return [trim(q), trim(r)];
}
// a polynomial node in v, or null
function poly(n, v){
  if (n.type === 'ConstantNode') return typeof n.value === 'number' ? [n.value] : null;
  if (n.type === 'SymbolNode') return n.name === v ? [0, 1] : null;
  if (n.type === 'ParenthesisNode') return poly(n.content, v);
  if (n.type === 'OperatorNode'){
    const A = n.args.map(a => poly(a, v));
    if (A.some(a => a === null)) return null;
    if (n.fn === 'unaryPlus') return A[0];
    if (n.fn === 'unaryMinus') return A[0].map(x => -x);
    if (n.fn === 'add' || n.fn === 'subtract') return pAdd(A[0], A[1], n.fn === 'add' ? 1 : -1);
    if (n.fn === 'multiply') return pMul(A[0], A[1]);
    if (n.fn === 'divide') return A[1].length === 1 && A[1][0] !== 0 ? A[0].map(x => x / A[1][0]) : null;
    if (n.fn === 'pow'){ const e = numOf(n.args[1]); if (e == null || !Number.isInteger(e) || e < 0 || e > 12) return null; let r = [1]; for (let i = 0; i < e; i++) r = pMul(r, A[0]); return r; }
  }
  return null;
}
CI.poly = poly;
// small fractions read as themselves, decimals only when nothing better fits
const rat = x => {
  if (!isFinite(x)) return null;
  if (Math.abs(x - Math.round(x)) < 1e-10) return [Math.round(x), 1];
  let h1 = 1, h0 = 0, k1 = 0, k0 = 1, b = x;
  for (let i = 0; i < 24; i++){ const a = Math.floor(b); [h1, h0] = [a * h1 + h0, h1]; [k1, k0] = [a * k1 + k0, k1]; if (k1 > 4000) return null; if (Math.abs(x - h1 / k1) < 1e-11 * Math.max(1, Math.abs(x))) return [h1, k1]; b = 1 / (b - a); if (!isFinite(b)) return null; }
  return null;
};
const KN = x => { const r = rat(x); return r && Math.abs(r[1]) < 1000 && r[1] !== 1 ? div(K(r[0]), K(r[1])) : K(x); };
const fnum = x => { const q = rat(x); return q && q[1] !== 1 && Math.abs(q[1]) < 1000 ? `${q[0]}/${q[1]}` : String(+x.toPrecision(8)); };
const fmtX = x => (x < 0 ? '−' : '') + fnum(Math.abs(x));
const xpow = (v, k) => k === 0 ? K(1) : k === 1 ? SY(v) : pow(SY(v), K(k));
// "x − 2", "(x + 1/2)" from a root
const factorOf = (v, r) => { const q = rat(r); if (q && q[1] === 1){ return q[0] === 0 ? SY(v) : q[0] > 0 ? sub(SY(v), K(q[0])) : add(SY(v), K(-q[0])); } return sub(SY(v), K(r)); };
const polyNode = (c, v) => { const L = []; c.forEach((a, i) => { if (Math.abs(a) < 1e-13) return; L.push(mul(K(a), xpow(v, i))); }); return L.length ? L.reduce((s, x) => add(s, x)) : K(0); };
const polyText = (c, v) => { const L = []; c.forEach((a, i) => { if (Math.abs(a) < 1e-13) return; const m = Math.abs(a), s = fnum(m); const t = i === 0 ? s : `${s === '1' ? '' : s}${v}${i > 1 ? '^' + i : ''}`; L.push((L.length ? (a < 0 ? ' − ' : ' + ') : (a < 0 ? '−' : '')) + t); }); return L.join('') || '0'; };
CI.polyText = polyText;

/* ---------- the check every answer must pass ---------- */
// differentiate F numerically and compare with f at points where both are finite
function check(F, f, v){
  const h = 1e-6, sc0 = new Map(); let good = 0, seen = 0;
  // a letter without a value is a constant: any value will do for the comparison
  f.traverse((q, p) => { if (q.type === 'SymbolNode' && p !== 'fn' && !['e', 'pi', 'i', v].includes(q.name) && !sc0.has(q.name)) sc0.set(q.name, 1.37 + 0.59 * sc0.size); });
  for (const x of [0.37, 1.13, -0.61, 2.71, -1.94, 3.41, 0.83, -2.37, 1.77, 4.19]){
    const y = evalu(f, v, x, sc0); if (!isFinite(y)) continue;
    const a = evalu(F, v, x + h, sc0), b = evalu(F, v, x - h, sc0);
    if (!isFinite(a) || !isFinite(b)) continue;
    seen++;
    const d = (a - b) / (2 * h), sc = Math.max(1, Math.abs(y));
    if (Math.abs(d - y) <= 2e-4 * sc) good++;
  }
  return seen >= 2 && good >= seen - 1;
}
CI.check = check;

/* ---------- the working, written the way the panels write it ---------- */
const INT = '∫';
const pw = s => String(s).replace(/\^\(([-\d/.]+)\)/g, '<sup>$1</sup>').replace(/\^(-?\d+(?:\.\d+)?)/g, '<sup>$1</sup>').replace(/<sup>-(\d+)/g, '<sup>−$1');
const eq = s => pw(String(s)).replace(/\*/g, '·');
const S1 = (t, ...l) => [t, l.filter(x => x != null && x !== '').map(eq)];
const unwrap = n => n && n.type === 'ParenthesisNode' ? unwrap(n.content) : n;
const fail = m => { const e = new Error(m); e.unknown = true; throw e; };

// a linear argument a·v + b
function linArg(n, v){ const c = poly(unwrap(n), v); if (!c || c.length > 2) return null; return {a: c[1] || 0, b: c[0] || 0, node: polyNode(c, v)}; }

// outer functions whose antiderivative with respect to their argument is known
const OUTER = {
  sin: g => neg(fn('cos', g)), cos: g => fn('sin', g), exp: g => fn('exp', g),
  sinh: g => fn('cosh', g), cosh: g => fn('sinh', g),
  tan: g => neg(fn('ln', abs(fn('cos', g)))), cot: g => fn('ln', abs(fn('sin', g))),
  sec: g => fn('ln', abs(add(fn('sec', g), fn('tan', g)))), csc: g => neg(fn('ln', abs(add(fn('csc', g), fn('cot', g))))),
  ln: g => sub(mul(g, fn('ln', g)), g),
  asin: g => add(mul(g, fn('asin', g)), fn('sqrt', sub(K(1), pow(g, K(2))))),
  acos: g => sub(mul(g, fn('acos', g)), fn('sqrt', sub(K(1), pow(g, K(2))))),
  atan: g => sub(mul(g, fn('atan', g)), div(fn('ln', add(K(1), pow(g, K(2)))), K(2))),
  abs: g => div(mul(g, abs(g)), K(2))
};
const NAMES = Object.keys(OUTER).map(k => k + '()').join(', ');

/* the rules that need no substitution: an atom, a power of a linear expression, or f(ax+b) */
function atomInt(n, v){
  n = unwrap(n);
  if (n.type === 'SymbolNode' && n.name === v) return {F: div(pow(SY(v), K(2)), K(2)), steps: [S1('Power rule', `${INT} ${v} d${v} = ${v}^2/2`, `n = 1, so ${v}^(n+1)/(n+1) = ${v}^2/2`)]};
  if (n.type === 'OperatorNode' && n.fn === 'pow'){
    const ex = linArg(n.args[1], v), bs = unwrap(n.args[0]);
    if (ex && ex.a && !hasV(bs, v)){
      const B = numOf(bs);
      if ((bs.type === 'SymbolNode' && bs.name === 'e') || (B != null && Math.abs(B - Math.E) < 1e-12)){
        const F = div(fn('exp', ex.node), K(ex.a));
        return {F, steps: [S1('Exponential rule', `${INT} e^(${show(ex.node)}) d${v}`, `with u = ${show(ex.node)}, du = ${fnum(ex.a)} d${v}`, `${INT} e^u du = e^u, so the answer is e^(${show(ex.node)})/${fnum(ex.a)}`)]};
      }
      if (B != null && B > 0){
        const F = div(pow(bs, ex.node), mul(K(ex.a), fn('ln', bs)));
        return {F, steps: [S1('Exponential rule', `${INT} ${show(bs)}^(${show(ex.node)}) d${v}`, `${INT} a^u du = a^u/ln a with a = ${fnum(B)} and u = ${show(ex.node)}`, `= ${showF(F)}`)]};
      }
    }
    const k = numOf(n.args[1]), base = linArg(n.args[0], v);
    if (k != null && base && base.a){
    if (Math.abs(k + 1) < 1e-12){
      const F = div(fn('ln', abs(base.node)), K(base.a));
      return {F, steps: [S1('Logarithm rule', `${INT} ${show(n)} d${v}: the power is −1, so the answer is a logarithm`, `${INT} (1/u) du = ln|u|, with u = ${show(base.node)} and du = ${fnum(base.a)} d${v}`, `= ${showF(F)}`)]};
    }
    const F = div(pow(base.node, K(k + 1)), K(base.a * (k + 1)));
    return {F, steps: [S1('Power rule', `${INT} ${show(n)} d${v}`, `raise the power by 1 and divide by the new power: u = ${show(base.node)}, du = ${fnum(base.a)} d${v}`, `${INT} u^${fnum(k)} du = u^${fnum(k + 1)}/${fnum(k + 1)} = ${showF(F)}`)]};
    }
  }
  if (n.type === 'OperatorNode' && n.fn === 'divide'){
    const top = numOf(n.args[0]), bt = unwrap(n.args[1]);
    if (top != null && bt.type === 'FunctionNode' && bt.name === 'sqrt'){ const g = linArg(bt.args[0], v);
      if (g && g.a){ const F = mul(K(2 * top / g.a), fn('sqrt', g.node));
        return {F, steps: [S1('Square root rule', `${INT} ${show(n)} d${v}`, `1/√u du = 2√u, with u = ${show(g.node)} and du = ${fnum(g.a)} d${v}`, `= ${showF(F)}`)]}; } }
    if (top != null && bt.type === 'FunctionNode' && bt.name === 'sqrt'){ const q = poly(unwrap(bt.args[0]), v);
      if (q && q.length === 3 && Math.abs(q[1]) < 1e-13 && q[2] < 0 && q[0] > 0){ const k = Math.sqrt(-q[2]), a = Math.sqrt(q[0]), F = mul(K(top / k), fn('asin', div(mul(K(k), SY(v)), K(a))));
        return {F, steps: [S1('Standard integral: arcsine', `${INT} ${show(n)} d${v}`, `${INT} du/√(a² − u²) = asin(u/a), with a = ${fnum(a)} and u = ${show(mul(K(k), SY(v)))}`, `= ${showF(F)}`)]}; } }
    const bot = linArg(n.args[1], v);
    if (top != null && bot && bot.a) return {F: mul(K(top / bot.a), fn('ln', abs(bot.node))), steps: [S1('Logarithm rule', `${INT} ${show(n)} d${v}`, `a constant over a linear expression: ${fnum(top)}/${fnum(bot.a)} · ln|${show(bot.node)}|`, `= ${showF(mul(K(top / bot.a), fn('ln', abs(bot.node))))}`)]};
  }
  if (n.type === 'OperatorNode' && n.fn === 'pow'){
    const g0 = unwrap(n.args[0]), m0 = numOf(n.args[1]);
    if (g0.type === 'FunctionNode' && g0.args.length === 1 && m0 != null){
      const G = linArg(g0.args[0], v);
      if (G && G.a){
        const T = {
          'tan2': {F: sub(fn('tan', G.node), G.node), t: 'tan²u du = tan u − u'},
          'cot2': {F: neg(add(fn('cot', G.node), G.node)), t: 'cot²u du = −cot u − u'},
          'sec2': {F: fn('tan', G.node), t: 'sec²u du = tan u'},
          'csc2': {F: neg(fn('cot', G.node)), t: 'csc²u du = −cot u'},
          'sec3': {F: mul(K(1 / 2), add(mul(fn('sec', G.node), fn('tan', G.node)), fn('ln', abs(add(fn('sec', G.node), fn('tan', G.node)))))), t: 'sec³u du = ½(sec u tan u + ln|sec u + tan u|)'}
        }[g0.name + m0];
        if (T) return {F: mul(K(1 / G.a), T.F), steps: [S1(`Standard integral: ${g0.name}^${m0}`, `${INT} ${show(n)} d${v}`, `with u = ${show(G.node)} and du = ${fnum(G.a)} d${v}`, T.t, `= ${showF(mul(K(1 / G.a), T.F))}`)]};
      }
    }
  }
  if (n.type === 'FunctionNode' && n.args.length === 1 && OUTER[n.name]){
    const g = linArg(n.args[0], v); if (!g || !g.a) return null;
    const F = mul(K(1 / g.a), OUTER[n.name](g.node));
    const rule = {sin: 'sin u du = −cos u', cos: 'cos u du = sin u', exp: 'e^u du = e^u', ln: 'ln u du = u ln u − u', tan: 'tan u du = −ln|cos u|', sec: 'sec u du = ln|sec u + tan u|', cot: 'cot u du = ln|sin u|', csc: 'csc u du = −ln|csc u + cot u|', atan: 'atan u du = u atan u − ½ln(1 + u²)', asin: 'asin u du = u asin u + √(1 − u²)', acos: 'acos u du = u acos u − √(1 − u²)', sinh: 'sinh u du = cosh u', cosh: 'cosh u du = sinh u', abs: '|u| du = u|u|/2'}[n.name];
    return {F, steps: [S1(`Standard integral: ${n.name}`, `${INT} ${show(n)} d${v}`, `with u = ${show(g.node)}, du = ${fnum(g.a)} d${v}, so d${v} = du/${fnum(g.a)}`, `${INT} ${rule}`, `= ${showF(F)}`)]};
  }
  return null;
}

/* ---------- the rule set ---------- */
function integ(n, v, ctx){
  ctx = ctx || {d: 0, anc: []};
  n = unwrap(n);
  if (ctx.d > 6) fail('This one needs more steps than the panel will take.');
  if (!hasV(n, v)) return {F: mul(n, SY(v)), steps: [S1('Constant rule', `${INT} ${show(n)} d${v} = ${show(n)}·${v}`)]};
  if (n.type === 'OperatorNode' && n.fn === 'unaryMinus'){
    const R = integ(n.args[0], v, ctx);
    return {F: neg(R.F), steps: R.steps};
  }
  if (n.type === 'OperatorNode' && (n.fn === 'add' || n.fn === 'subtract')){
    const A = integ(n.args[0], v, ctx), B = integ(n.args[1], v, ctx);
    const F = n.fn === 'add' ? add(A.F, B.F) : sub(A.F, B.F);
    return {F, steps: [S1('Split into terms', `${INT} (${show(n.args[0])}) ${n.fn === 'add' ? '+' : '−'} (${show(n.args[1])}) d${v}: integrate each term on its own`)].concat(A.steps, B.steps)};
  }
  if (n.type === 'OperatorNode' && n.fn === 'multiply'){
    // the constants, those under a fraction bar included: x·(ln x/ln 10) is (1/ln 10)·(x ln x)
    const cs = [], rest = [];
    factorsOf(n).forEach(a => { if (!hasV(a, v)) cs.push(a); else if (a.type === 'OperatorNode' && a.fn === 'divide' && !hasV(a.args[1], v)){ rest.push(a.args[0]); cs.push(div(K(1), a.args[1])); } else rest.push(a); });
    if (cs.length && rest.length){
      const c = cs.reduce((s, a) => mul(s, a)), inner = rest.length === 1 ? rest[0] : rest.reduce((s, a) => mul(s, a));
      const R = integ(inner, v, ctx);
      return {F: mul(c, R.F), steps: [S1('Pull out the constant', `${INT} ${show(c)}·(${show(inner)}) d${v} = ${show(c)}·${INT} (${show(inner)}) d${v}`)].concat(R.steps)};
    }
  }
  if (n.type === 'OperatorNode' && n.fn === 'divide' && !hasV(n.args[1], v)){
    const R = integ(n.args[0], v, ctx);
    return {F: div(R.F, n.args[1]), steps: [S1('Divide by the constant', `${INT} (${show(n.args[0])})/${show(n.args[1])} d${v}`)].concat(R.steps)};
  }
  const a = atomInt(n, v); if (a) return a;
  const pf = rationalInt(n, v, ctx); if (pf) return pf;
  const tg = trigInt(n, v, ctx); if (tg) return tg;
  const us = uSub(n, v, ctx); if (us) return us;
  const et = expTrig(n, v); if (et) return et;
  const bp = byParts(n, v, ctx); if (bp) return bp;
  if ((ctx.ex || 0) < 2){ const ex2 = clean(expand(n)); if (show(ex2) !== show(n)){ const R = integ(ex2, v, {...ctx, ex: (ctx.ex || 0) + 1, d: ctx.d + 1}); return {F: R.F, steps: [S1('Multiply out the brackets', `${INT} ${show(n)} d${v} = ${INT} ${show(ex2)} d${v}`)].concat(R.steps)}; } }
  fail(`This one is outside the rules here (${show(n)}). The panel does the power rule, standard forms, u-substitution, by parts, partial fractions and the usual trigonometric integrals.`);
}
CI.integ = integ;

/* ---------- rational functions: polynomial part and partial fractions ---------- */
const cx = (re, im) => ({re, im});
const cadd = (a, b) => cx(a.re + b.re, a.im + b.im);
const csub = (a, b) => cx(a.re - b.re, a.im - b.im);
const cmul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const cdiv = (a, b) => { const d = b.re * b.re + b.im * b.im; return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
const cabs = a => Math.hypot(a.re, a.im);
// all roots of a polynomial (coefficients lowest first), Durand–Kerner
function roots(c){
  c = trim(c.slice()); const n = c.length - 1; if (n < 1) return [];
  const a = c.map(x => x / c[n]);
  const R = 1 + Math.max(...a.map(Math.abs));
  let z = Array.from({length: n}, (_, i) => cx(R * 0.6 * Math.cos(2 * Math.PI * i / n + 0.4), R * 0.6 * Math.sin(2 * Math.PI * i / n + 0.4)));
  const ev = x => a.reduceRight((s, k) => cadd(cmul(s, x), cx(k, 0)), cx(0, 0));
  for (let it = 0; it < 400; it++){
    let delta = 0;
    z = z.map((zi, i) => { let den = cx(1, 0); z.forEach((zj, j) => { if (i !== j) den = cmul(den, csub(zi, zj)); }); const nz = csub(zi, cdiv(ev(zi), den)); delta = Math.max(delta, cabs(csub(nz, zi))); return nz; });
    if (delta < 1e-14) break;
  }
  return z;
}
const near = (a, b) => Math.abs(a - b) < 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));
// solve A x = b by Gaussian elimination with partial pivoting
function linsolve(A, b){
  const n = A.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++){
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = 0; i < n; i++) if (i !== c){ const k = M[i][c] / M[c][c]; for (let j = c; j <= n; j++) M[i][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// snap a coefficient to a small fraction when it is one
const snap = x => { const q = rat(x); return q && q[1] <= 999 ? q[0] / q[1] : x; };
// factor a denominator into linear and irreducible quadratic factors with multiplicities
function factorPoly(c, v){
  const R = roots(c), fac = [];
  const used = new Array(R.length).fill(false);
  for (let i = 0; i < R.length; i++){
    if (used[i]) continue;
    const r = R[i];
    if (Math.abs(r.im) < 1e-7 * Math.max(1, Math.abs(r.re))){
      const re = snap(r.re); let k = 1; used[i] = true;
      for (let j = i + 1; j < R.length; j++) if (!used[j] && Math.abs(R[j].im) < 1e-7 && near(R[j].re, re)){ used[j] = true; k++; }
      fac.push({lin: [snap(-re), 1], k, real: re});
    } else {
      let pairs = 1; used[i] = true;
      const re = snap(r.re), im2 = r.re * r.re + r.im * r.im;
      for (let j = i + 1; j < R.length; j++) if (!used[j] && near(R[j].re, r.re) && near(-R[j].im, r.im)){ used[j] = true; pairs++; }
      fac.push({quad: [snap(im2), snap(-2 * r.re), 1], k: Math.max(1, Math.round(pairs / 2)), re: r.re, im: r.im});
    }
  }
  return fac;
}
const pnorm = (c, k) => { let r = [1]; for (let i = 0; i < k; i++) r = pMul(r, c); return r; };

function rationalInt(n, v, ctx){
  const N0 = unwrap(n);
  let P, Q;
  if (N0.type === 'OperatorNode' && N0.fn === 'divide'){ P = poly(unwrap(N0.args[0]), v); Q = poly(unwrap(N0.args[1]), v); }
  else { P = poly(N0, v); Q = [1]; }
  if (!P || !Q) return null;
  P = trim(P); Q = trim(Q);
  if (pdeg(Q) === 0){ const R = integ(mul(K(P[0] / Q[0]), Q.length === 1 ? K(1) : polyNode(Q, v)), v, ctx); return R; }
  const steps = [], parts = [];
  let rest = P;
  if (pdeg(P) >= pdeg(Q)){
    const [q, r] = pDiv(P, Q);
    steps.push(S1('Divide first: the top has degree ' + pdeg(P) + ', the bottom has degree ' + pdeg(Q), `(${polyText(P, v)}) ÷ (${polyText(Q, v)}) = ${polyText(q, v)} with remainder ${polyText(r, v)}`, `${polyText(P, v)}/(${polyText(Q, v)}) = ${polyText(q, v)} + (${polyText(r, v)})/(${polyText(Q, v)})`));
    for (let i = 0; i < q.length; i++) if (Math.abs(q[i]) > 1e-13) parts.push(i === 0 ? mul(K(q[i]), SY(v)) : mul(K(q[i] / (i + 1)), pow(SY(v), K(i + 1))));
    rest = r;
  }
  if (pdeg(rest) < 0 || rest.every(x => Math.abs(x) < 1e-13)) return {F: parts.length ? parts.reduce((a, b) => add(a, b)) : K(0), steps: steps.length ? steps : [S1('Polynomial', `${INT} ${show(n)} d${v}`)]};
  const fac = factorPoly(Q, v);
  if (fac.some(f => f.quad && f.k > 1)) fail('The bottom has a repeated quadratic factor, which is past the partial fractions this panel does.');
  // unknowns: linear factor of multiplicity k has k constants; quadratic factor has one linear numerator
  const terms = []; let nx = 0;
  fac.forEach(f => {
    const others = pDiv(Q, pnorm(f.lin || f.quad, f.k))[0];
    if (f.lin) for (let j = 1; j <= f.k; j++){ terms.push({poly: pMul(others, pnorm(f.lin, f.k - j)), idx: [nx++], fac: f, j}); }
    else terms.push({poly: pMul(others, [0, 1]), idx: [nx++], fac: f, j: 1}, {poly: pMul(others, [1]), idx: [nx++], fac: f, j: 1, c: true});
  });
  const A = Array.from({length: nx}, () => new Array(nx).fill(0)), b = new Array(nx).fill(0);
  terms.forEach(t => { t.poly.forEach((co, d) => { if (d < nx) A[d][t.idx[0]] += co; }); });
  for (let d = 0; d < nx; d++) b[d] = rest[d] || 0;
  const sol = linsolve(A, b);
  if (!sol) fail('The partial fractions for this denominator could not be worked out.');
  terms.forEach(t => { t.c0 = snap(sol[t.idx[0]]); });
  // write the decomposition out
  const deco = [];
  terms.forEach((t, i) => {
    const den = pnorm(t.fac.lin || t.fac.quad, t.j);
    if (t.fac.lin) deco.push(`(${fnum(t.c0)})/(${polyText(den, v)})`);
    else if (!t.c) deco.push(`(${fnum(t.c0)}${v} + ${fnum((terms[i + 1] || {c0: 0}).c0)})/(${polyText(den, v)})`);
  });
  steps.push(S1('Partial fractions: the bottom factors as ' + fac.map(f => `(${polyText(f.lin || f.quad, v)})${f.k > 1 ? '^' + f.k : ''}`).join(''), `${polyText(rest, v)}/(${polyText(Q, v)}) = ${deco.join(' + ')}`));
  // integrate each piece
  terms.forEach((t, i) => {
    if (t.c) return;
    const nxt = t.fac.quad ? (terms[i + 1] || {c0: 0}).c0 : 0;
    if (Math.abs(t.c0) < 1e-13 && Math.abs(nxt) < 1e-13) return;
    if (t.fac.lin){
      const r = -t.fac.lin[0];
      const F = t.j === 1 ? mul(K(t.c0), fn('ln', abs(sub(SY(v), K(r))))) : div(K(t.c0), mul(K(1 - t.j), pow(sub(SY(v), K(r)), K(t.j - 1))));
      parts.push(F);
      steps.push(S1(t.j === 1 ? `Term ${i + 1}: a constant over a linear factor` : `Term ${i + 1}: a constant over a repeated linear factor`, `${INT} ${fnum(t.c0)}/(${v} ${r >= 0 ? '−' : '+'} ${fnum(Math.abs(r))})${t.j > 1 ? '^' + t.j : ''} d${v} = ${showF(F)}`));
    } else {
      const bb = t.fac.quad[1], cc = t.fac.quad[0], B = t.c0, C = nxt;
      const disc = 4 * cc - bb * bb;
      if (disc <= 1e-12) fail('A quadratic factor with no real roots turned out to have one.');
      const half = B / 2, rem = C - half * bb;
      let F = K(0); const L = [];
      if (Math.abs(half) > 1e-13){ const t1 = mul(K(half), fn('ln', abs(polyNode(t.fac.quad, v)))); F = add(F, t1); L.push(`${INT} ${fnum(half)}(2${v} ${bb >= 0 ? '+' : '−'} ${fnum(Math.abs(bb))})/(${polyText(t.fac.quad, v)}) d${v} = ${showF(t1)}`); }
      if (Math.abs(rem) > 1e-13){ const k2 = 2 * rem / Math.sqrt(disc), arg = div(add(mul(K(2), SY(v)), K(bb)), K(Math.sqrt(disc))); const t2 = mul(K(k2), fn('atan', arg)); F = add(F, t2); L.push(`${INT} ${fnum(rem)}/(${polyText(t.fac.quad, v)}) d${v} = ${showF(t2)}`); }
      parts.push(F);
      steps.push(S1('Term ' + (i + 1) + ': a linear top over an irreducible quadratic', `split ${fnum(B)}${v} ${C >= 0 ? '+' : '−'} ${fnum(Math.abs(C))} into ${fnum(half)}·(2${v} ${bb >= 0 ? '+' : '−'} ${fnum(Math.abs(bb))}) ${rem >= 0 ? '+' : '−'} ${fnum(Math.abs(rem))}`, ...L));
    }
  });
  const F = parts.length ? parts.reduce((a, b) => add(a, b)) : K(0);
  return {F, steps};
}

/* ---------- trigonometric integrals ---------- */
const binom = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
const flatten = n => { n = unwrap(n); const out = []; const walk = (x, s) => { x = unwrap(x); if (x.type === 'OperatorNode' && x.fn === 'add'){ walk(x.args[0], s); walk(x.args[1], s); } else if (x.type === 'OperatorNode' && x.fn === 'subtract'){ walk(x.args[0], s); walk(x.args[1], -s); } else if (x.type === 'OperatorNode' && x.fn === 'unaryMinus'){ walk(x.args[0], -s); } else out.push({node: x, s}); }; walk(n, 1); return out; };
function expand(n, d = 0){
  n = unwrap(n); if (d > 6 || n.type !== 'OperatorNode') return n;
  if (n.fn === 'multiply'){
    let terms = [K(1)];
    n.args.forEach(f => { const A = flatten(expand(f, d + 1)), out = []; terms.forEach(t => A.forEach(a => out.push(a.s > 0 ? mul(t, a.node) : neg(mul(t, a.node))))); terms = out; });
    return terms.reduce((a, b) => add(a, b));
  }
  if (n.fn === 'add' || n.fn === 'subtract') return new math.OperatorNode(n.fn === 'add' ? '+' : '-', n.fn, [expand(n.args[0], d + 1), expand(n.args[1], d + 1)]);
  if (n.fn === 'unaryMinus') return neg(expand(n.args[0], d + 1));
  return n;
}
const factorsOf = n => { n = unwrap(n); const out = []; const walk = x => { x = unwrap(x); if (x.type === 'OperatorNode' && x.fn === 'multiply') x.args.forEach(walk); else out.push(x); }; walk(n); return out; };
const trigPow = f => {
  f = unwrap(f);
  if (f.type === 'FunctionNode' && ['sin', 'cos', 'tan', 'sec', 'csc', 'cot'].includes(f.name) && f.args.length === 1) return {f: f.name, m: 1, arg: f.args[0]};
  if (f.type === 'OperatorNode' && f.fn === 'pow' && unwrap(f.args[0]).type === 'FunctionNode'){ const g = unwrap(f.args[0]), m = numOf(f.args[1]); if (g.args.length === 1 && ['sin', 'cos', 'tan', 'sec', 'csc', 'cot'].includes(g.name) && m != null && Number.isInteger(m) && m >= 0) return {f: g.name, m, arg: g.args[0]}; }
  return null;
};
const dbl = g => mul(K(2), g);
// sin^m u or cos^m u with m even, by the half-angle formula
function halfAngle(f, m, g){
  const u = fn('cos', dbl(g)), h = m / 2, terms = [];

  for (let j = 0; j <= h; j++){ const c = binom(h, j) * (f === 'sin' && j % 2 ? -1 : 1); terms.push(mul(K(c), j === 0 ? K(1) : (j === 1 ? u : pow(u, K(j))))); }
  return div(terms.reduce((a, b) => add(a, b)), K(Math.pow(2, h)));
}
// sin^m u = sin u (1 − cos²u)^((m−1)/2), and the same for cos with sin
function oddSplit(f, m, g){
  const other = f === 'sin' ? 'cos' : 'sin', h = (m - 1) / 2, terms = [];
  for (let j = 0; j <= h; j++){ const c = binom(h, j) * (j % 2 ? -1 : 1); terms.push(mul(K(c), pow(fn(other, g), K(2 * j)))); }
  return mul(fn(f, g), terms.reduce((a, b) => add(a, b)));
}
function trigInt(n, v, ctx){
  const F = factorsOf(n), T = F.map(trigPow);
  if (T.every(x => x) && T.length){
    const args = T.map(x => show(simp(x.arg)));
    const same = args.every(a => a === args[0]);
    const g = linArg(T[0].arg, v);
    if (same && g && g.a && (ctx.rw || 0) < 4){
      const sin = T.filter(x => x.f === 'sin').reduce((s, x) => s + x.m, 0), cos = T.filter(x => x.f === 'cos').reduce((s, x) => s + x.m, 0), tan = T.filter(x => x.f === 'tan').reduce((s, x) => s + x.m, 0), sec = T.filter(x => x.f === 'sec').reduce((s, x) => s + x.m, 0);
      let re = null, why = '';
      if (sin + cos === T.reduce((s, x) => s + x.m, 0) && (sin > 1 || cos > 1)){
        if (cos % 2 === 1 && cos > 0){ re = T.reduce((s, x) => mul(s, x.f === 'cos' ? (x.m === 1 ? fn('cos', x.arg) : oddSplit('cos', x.m, x.arg)) : (x.m === 1 ? fn('sin', x.arg) : pow(fn('sin', x.arg), K(x.m)))), K(1)); why = 'the odd power of cos gives du = cos u du, so the rest is written in sin u'; }
        else if (sin % 2 === 1 && sin > 0){ re = T.reduce((s, x) => mul(s, x.f === 'sin' ? (x.m === 1 ? fn('sin', x.arg) : oddSplit('sin', x.m, x.arg)) : (x.m === 1 ? fn('cos', x.arg) : pow(fn('cos', x.arg), K(x.m)))), K(1)); why = 'the odd power of sin gives du = sin u du, so the rest is written in cos u'; }
        else { re = T.reduce((s, x) => mul(s, x.m % 2 === 0 ? halfAngle(x.f, x.m, x.arg) : (x.m === 1 ? fn(x.f, x.arg) : pow(fn(x.f, x.arg), K(x.m)))), K(1)); why = 'both powers are even: use sin²u = (1 − cos 2u)/2 and cos²u = (1 + cos 2u)/2'; }
      } else if (T.length === 1 && tan > 1 && tan % 2 === 0 && (ctx.rw || 0) < 4){
        const g2 = T[0].arg, h = tan / 2, terms = [];
        for (let j = 0; j <= h; j++) terms.push(mul(K(binom(h, j) * (j % 2 ? -1 : 1)), j === 0 ? K(1) : pow(fn('sec', g2), K(2 * j))));
        const R = integ(clean(terms.reduce((a, b) => add(a, b))), v, {...ctx, rw: (ctx.rw || 0) + 1, d: ctx.d + 1});
        return {F: R.F, steps: [S1('Rewrite the tangent', `${INT} ${show(n)} d${v}`, `tan²u = sec²u − 1, used ${h} time${h > 1 ? 's' : ''}`, `= ${INT} ${show(clean(terms.reduce((a, b) => add(a, b))))} d${v}`)].concat(R.steps)};
      } else if (tan + sec === T.reduce((s, x) => s + x.m, 0) && (tan > 1 || sec > 1)){
        if (sec % 2 === 0 && sec > 0){ re = T.reduce((s, x) => mul(s, x.f === 'sec' ? (x.m === 1 ? fn('sec', x.arg) : mul(pow(fn('sec', x.arg), K(x.m - 2)), add(K(1), pow(fn('tan', x.arg), K(2))))) : (x.m === 1 ? fn('tan', x.arg) : pow(fn('tan', x.arg), K(x.m)))), K(1)); why = 'the even power of sec gives du = sec²u du, and sec²u = 1 + tan²u'; }
        else if (tan % 2 === 1 && tan > 0){ re = T.reduce((s, x) => mul(s, x.f === 'tan' ? (x.m === 1 ? fn('tan', x.arg) : mul(fn('tan', x.arg), pow(add(pow(fn('sec', x.arg), K(2)), K(-1)), K((x.m - 1) / 2)))) : (x.m === 1 ? fn('sec', x.arg) : pow(fn('sec', x.arg), K(x.m)))), K(1)); why = 'the odd power of tan gives du = sec u tan u du, and tan²u = sec²u − 1'; }
      }
      if (re){
        const R = integ(clean(re), v, {...ctx, rw: (ctx.rw || 0) + 1, d: ctx.d + 1});
        return {F: R.F, steps: [S1('Rewrite the trigonometric integral', `${INT} ${show(n)} d${v}`, `${why}`, `= ${INT} ${show(clean(re))} d${v}`)].concat(R.steps)};
      }
    }
    // sin A cos B and the like: product to sum
    if (!same && T.length === 2 && T[0].m === 1 && T[1].m === 1 && (ctx.rw || 0) < 4){
      const A = T[0].arg, B = T[1].arg, p = add(A, B), q = sub(A, B);
      const pair = {sin: {sin: s => div(sub(fn('cos', q), fn('cos', p)), K(2)), cos: s => div(add(fn('sin', p), fn('sin', q)), K(2))}, cos: {sin: s => div(add(fn('sin', p), fn('sin', q)), K(2)), cos: s => div(add(fn('cos', q), fn('cos', p)), K(2))}};
      const re = pair[T[0].f][T[1].f]();
      const R = integ(expand(re), v, {...ctx, rw: (ctx.rw || 0) + 1, d: ctx.d + 1});
      return {F: R.F, steps: [S1('Product to sum', `${INT} ${show(n)} d${v}`, `with A = ${show(A)}, B = ${show(B)}: ${T[0].f} A · ${T[1].f} B = ${show(re)}`, `= ${INT} ${show(expand(re))} d${v}`)].concat(R.steps)};
    }
  }
  return null;
}

/* ---------- u-substitution ---------- */
// n/du with the common factors cancelled: each side as a coefficient and powers of its factors
function quotient(n, du){
  const M = new Map(); let c = 1;
  const put = (x, e) => { x = unwrap(x); const k = numOf(x);
    if (k != null){ c *= Math.pow(k, e); return; }
    if (x.type === 'OperatorNode'){
      if (x.fn === 'multiply') return x.args.forEach(a => put(a, e));
      if (x.fn === 'divide'){ put(x.args[0], e); return put(x.args[1], -e); }
      if (x.fn === 'unaryMinus'){ c *= Math.pow(-1, e); return put(x.args[0], e); }
      if (x.fn === 'pow'){ const p = numOf(x.args[1]); if (p != null && Number.isInteger(p)) return put(x.args[0], e * p); }
    }
    if (x.type === 'FunctionNode' && x.name === 'sqrt') return put(x.args[0], e / 2);
    const key = show(x), o = M.get(key) || {x, e: 0}; o.e += e; M.set(key, o); };
  put(n, 1); put(du, -1);
  if (!isFinite(c)) return null;
  const P = s => [...M.values()].filter(o => o.e * s > 1e-12).map(o => Math.abs(o.e) === 1 ? o.x : Math.abs(o.e) === 0.5 ? fn('sqrt', o.x) : pow(o.x, K(Math.abs(o.e))));
  const up = P(1), dn = P(-1), top = c !== 1 || !up.length ? mul(K(c), ...up) : mul(...up);
  return dn.length ? div(top, mul(...dn)) : top;
}
function candidates(n, v){
  const out = [], seen = new Set();
  const push = x => { const k = show(x); if (!seen.has(k) && hasV(x, v)){ seen.add(k); out.push(x); } };
  const walk = x => {
    x = unwrap(x);
    if (x.type === 'OperatorNode'){
      if (x.fn === 'pow'){ push(unwrap(x.args[0])); push(unwrap(x.args[1])); push(x); }
      if (x.fn === 'divide') push(unwrap(x.args[1]));
      x.args.forEach(walk);
    } else if (x.type === 'FunctionNode'){ if (x.args.length === 1){ push(x.args[0]); push(x); } x.args.forEach(walk); }
    else if (x.type === 'OperatorNode') x.args.forEach(walk);
  };
  factorsOf(n).forEach(f => { const p = poly(f, v); if (p && pdeg(p) >= 1) push(f); walk(f); });
  return out;
}
function uSub(n, v, ctx){
  if (ctx.d > 5) return null;
  for (const u of candidates(n, v)){
    if (show(u) === v) continue;
    let du; try { du = deriv(u, v); } catch (e){ continue; }
    if (!hasV(du, v) && numOf(du) === 0) continue;
    // everything left must be a function of u alone; math.js may cancel more, or the factors may
    const U = new math.SymbolNode('u'); let R = null, qU = null;
    for (const make of [() => simp(div(n, du)), () => quotient(n, du), () => quotient(simp(n), du)]){
      try { const q = make(); if (!q) continue; qU = clean(subst(q, u, U)); if (hasV(qU, v)) continue; R = integ(qU, 'u', {...ctx, d: ctx.d + 1, rw: ctx.rw}); break; } catch (e){ R = null; }
    }
    if (!R) continue;
    const F = subst(R.F, U, u);
    if (hasV(F, 'u')) continue;
    const back = `every u becomes ${show(u)}: ${show(F).split('u').join('(' + show(u) + ')')}`;
    const head = [S1('Substitution', `${INT} ${show(n)} d${v}`, `let u = ${show(u)}, so du = ${show(du)} d${v}`, `the integral becomes ${INT} ${show(qU)} du`)];
    return {F, steps: head.concat(R.steps, [S1('Put u back', back, `= ${showF(F)}`)])};
  }
  return null;
}

/* ---------- e^(ax)·sin(bx) and e^(ax)·cos(bx): by parts twice, then solve for the integral ---------- */
function expTrig(n, v){
  const F = factorsOf(n), cs = F.filter(f => !hasV(f, v)), tv = F.filter(f => hasV(f, v));
  if (tv.length !== 2) return null;
  const isExp = f => { const u = unwrap(f); if (u.type === 'OperatorNode' && u.fn === 'pow' && unwrap(u.args[0]).type === 'SymbolNode' && unwrap(u.args[0]).name === 'e') return linArg(u.args[1], v); return null; };
  const isTrig = f => { const u = unwrap(f); if (u.type === 'FunctionNode' && ['sin', 'cos'].includes(u.name)) return {name: u.name, arg: linArg(u.args[0], v)}; return null; };
  const E = isExp(tv[0]) || isExp(tv[1]), T = isTrig(tv[0]) || isTrig(tv[1]);
  if (!E || !T || !E.a || !T.arg || !T.arg.a || E.b || T.arg.b) return null;
  const a = E.a, b = T.arg.a, c = cs.length ? numOf(cs.reduce((x, y) => mul(x, y))) : 1;
  if (c == null) return null;
  const sn = T.name === 'sin', D = a * a + b * b;
  const e = fn('exp', E.node), S = fn('sin', T.arg.node), C = fn('cos', T.arg.node);
  const F1 = sn ? mul(K(c / D), mul(e, add(mul(K(a), S), mul(K(-b), C)))) : mul(K(c / D), mul(e, add(mul(K(a), C), mul(K(b), S))));
  const other = sn ? 'cos' : 'sin', E1 = `e^(${show(E.node)})`, tx = show(T.arg.node), B = b < 0 ? `(${fnum(b)})` : fnum(b);
  return {F: F1, steps: [
    S1('By parts twice', `${INT} ${show(n)} d${v}`, `round 1: u = e^(${show(E.node)}), dv = ${T.name}(${show(T.arg.node)}) d${v}  ⇒  du = ${fnum(a)}e^(${show(E.node)}) d${v}, v = ${sn ? '−cos' : 'sin'}(${show(T.arg.node)})/${fnum(b)}`),
    S1('The same integral returns', `I = ${INT} ${E1} ${T.name}(${tx}) d${v},  J = ${INT} ${E1} ${other}(${tx}) d${v}`, `round 1 gives I = ${sn ? '−' : ''}${E1} ${other}(${tx})/${B} ${sn ? '+' : '−'} (${fnum(a)}/${B}) J`, `round 2 gives J = ${sn ? '' : '−'}${E1} ${T.name}(${tx})/${B} ${sn ? '−' : '+'} (${fnum(a)}/${B}) I`),
    S1('Solve for I', `putting the two together: I = ${E1} (${fnum(a)} ${T.name}(${tx}) ${(sn ? -b : b) >= 0 ? '+' : '−'} ${fnum(Math.abs(b))} ${other}(${tx}))/${fnum(D)}`, `${c === 1 ? '' : `with the constant ${fnum(c)}: `}= <b>${showF(F1)}</b>`)]};
}

/* ---------- integration by parts ---------- */
const LIATE = (n, v) => {
  n = unwrap(n);
  if (n.type === 'FunctionNode'){ if (['ln', 'log'].includes(n.name)) return 1; if (['asin', 'acos', 'atan'].includes(n.name)) return 1; return 4; }
  if (n.type === 'SymbolNode') return 2;
  if (n.type === 'OperatorNode' && n.fn === 'pow'){ const b = unwrap(n.args[0]); if (b.type === 'FunctionNode' && b.name === 'ln') return 1; if ((b.type === 'SymbolNode' && b.name === 'e') || !hasV(b, v || 'x')) return 4; return hasV(unwrap(n.args[1]), v || 'x') ? 3 : 2; }
  if (n.type === 'OperatorNode' && (n.fn === 'multiply' || n.fn === 'divide')) return 2;
  return 5;
};
function byParts(n, v, ctx){
  if (ctx.d > 5) return null;
  const F = factorsOf(n);
  let u = null, dv = null;
  if (F.length >= 2){
    const sorted = F.slice().sort((a, b) => LIATE(a, v) - LIATE(b, v));
    u = sorted[0]; dv = F.filter(f => f !== u).reduce((a, b) => mul(a, b));
    if (LIATE(u, v) === 5 && LIATE(sorted[sorted.length - 1], v) === 5) return null;
  } else if (F.length === 1 && (F[0].type === 'FunctionNode' || (F[0].type === 'OperatorNode' && F[0].fn === 'pow' && unwrap(F[0].args[0]).name === 'ln'))){ u = F[0]; dv = K(1); }
  else return null;
  let du; try { du = deriv(u, v); } catch (e){ return null; }
  let R1; try { R1 = integ(dv, v, {...ctx, d: ctx.d + 1, rw: ctx.rw}); } catch (e){ return null; }
  const vn = R1.F;
  const rest = simp(mul(vn, du));
  // back to the same integral: solve I = u·v − c·I
  const c = (() => { const a = evalu(rest, v, 0.731), b = evalu(n, v, 0.731), a2 = evalu(rest, v, 1.317), b2 = evalu(n, v, 1.317); if (!isFinite(a) || !isFinite(b) || !isFinite(a2) || !isFinite(b2) || Math.abs(b) < 1e-12 || Math.abs(b2) < 1e-12) return null; const k1 = a / b, k2 = a2 / b2; return Math.abs(k1 - k2) < 1e-9 ? k1 : null; })();
  if (c != null && Math.abs(1 + c) > 1e-9){
    const F1 = div(mul(u, vn), K(1 + c));
    return {F: F1, steps: [S1('By parts: ∫ u dv = uv − ∫ v du', `${INT} ${show(n)} d${v}`, `take u = ${show(u)}, dv = ${show(dv)} d${v}, so du = ${show(du)} d${v} and v = ${show(vn)}`, `= ${show(mul(u, vn))} − ${INT} ${show(rest)} d${v}`), S1('The same integral comes back', `the new integral is ${fnum(c)} times the one we started with, so`, `I = ${show(mul(u, vn))} − (${fnum(c)})I  ⇒  I = ${showF(F1)}`)]};
  }
  let R2; try { R2 = integ(rest, v, {...ctx, d: ctx.d + 1, rw: ctx.rw}); } catch (e){ return null; }
  const F1 = sub(mul(u, vn), R2.F);
  return {F: F1, steps: [S1('By parts: ∫ u dv = uv − ∫ v du', `${INT} ${show(n)} d${v}`, `take u = ${show(u)}, dv = ${show(dv)} d${v}`, `then du = ${show(du)} d${v} and v = ${show(vn)}`, `= ${show(mul(u, vn))} − ${INT} ${show(rest)} d${v}`)].concat(R2.steps)};
}

/* ---------- the public calls ---------- */
// an antiderivative of src in v, with its working; throws a plain-language error when the rules cannot do it
CI.antiderivative = (src, v) => {
  v = v && /^[A-Za-z_]\w*$/.test(String(v)) ? String(v) : 'x';
  const f = parse(src, v);
  let R;
  try { R = integ(f, v, {d: 0, rw: 0}); }
  catch (e){ if (e.unknown) throw new Error(e.message.replace(/^\(|\)$/g, '')); throw e; }
  let F = R.F;
  try { const s = simp(F); if (check(s, f, v)) F = s; } catch (e){}
  if (!check(F, f, v)) throw new Error(`The rules found ${show(F)}, but differentiating that does not give ${show(f)} again, so it is not shown as an answer.`);
  const steps = [S1('The integral', `${INT} ${show(f)} d${v}`)].concat(R.steps, [S1('Answer', `${INT} ${show(f)} d${v} = <b>${show(F)} + C</b>`), S1('Check by differentiating', `d/d${v} (${show(F)}) = ${show(deriv(F, v))} = ${show(f)} ✓`)]);
  return {F, text: showF(F), html: show(F), steps, integrand: show(f)};
};

/* numerical integration: the partition, the values at its points, and the sum */
const adsimpson = (f, a, b, eps = 1e-11) => {
  let N = 0;
  const S = (a, b, fa, fm, fb) => (b - a) / 6 * (fa + 4 * fm + fb);
  const rec = (a, b, fa, fm, fb, whole, eps, depth) => { const m = (a + b) / 2, lm = (a + m) / 2, rm = (m + b) / 2, fl = f(lm), fr = f(rm); if (++N > 60000 || !isFinite(fl + fr)) throw new Error('no value'); const L = S(a, m, fa, fl, fm), R = S(m, b, fm, fr, fb); if (depth <= 0 && Math.abs(L + R - whole) > 1e-8 * Math.max(1, Math.abs(whole))) throw new Error('no value'); // an asymptote inside the interval
    if (depth <= 0 || Math.abs(L + R - whole) <= 15 * eps) return L + R + (L + R - whole) / 15; return rec(a, m, fa, fl, fm, L, eps / 2, depth - 1) + rec(m, b, fm, fr, fb, R, eps / 2, depth - 1); };
  const P = 37, h = (b - a) / P; let s = 0;
  for (let i = 0; i < P; i++){ const x0 = a + i * h, x1 = x0 + h; s += rec(x0, x1, f(x0), f((x0 + x1) / 2), f(x1), S(x0, x1, f(x0), f((x0 + x1) / 2), f(x1)), eps / P, 40); }
  return s;
};
CI.METHODS = [['left', 'Left Riemann sum'], ['right', 'Right Riemann sum'], ['mid', 'Midpoint Riemann sum'], ['trap', 'Trapezoid rule'], ['simpson', 'Simpson’s rule']];
CI.numeric = (src, v, a, b, n, method) => {
  v = v && /^[A-Za-z_]\w*$/.test(String(v)) ? String(v) : 'x';
  const f = parse(src, v), F = x => evalu(f, v, x);
  a = +a; b = +b; n = +n; method = String(method || 'left').toLowerCase(); method = {midpoint: 'mid', middle: 'mid', trapezoid: 'trap', trapz: 'trap'}[method] || method;
  if (!CI.METHODS.some(m => m[0] === method)) throw new Error('The kind of sum is left, right or midpoint.');
  if (!isFinite(a) || !isFinite(b)) throw new Error('Give both limits as numbers.');
  if (!(n >= 1) || !Number.isInteger(n)) throw new Error('n is the number of parts: give a whole number of at least 1.');
  if (n > 2000) throw new Error('n is capped at 2000 parts here; the table would be unreadable above that.');
  if (!(b > a)) throw new Error('The upper limit must be greater than the lower one.');
  if (method === 'simpson' && n % 2) throw new Error('Simpson’s rule needs an even number of parts. Use n = ' + (n + 1) + ' or ' + (n - 1) + '.');
  const h = (b - a) / n, x = Array.from({length: n + 1}, (_, i) => a + i * h), fx = x.map(F);
  if (fx.some(y => !isFinite(y))) throw new Error('The function has no value at one of the partition points, so this sum cannot be formed. Move the interval so it stays inside the domain.');
  const mid = Array.from({length: n}, (_, i) => (x[i] + x[i + 1]) / 2), fm = mid.map(F);
  let total, terms;
  if (method === 'left'){ terms = fx.slice(0, n); total = h * terms.reduce((s, y) => s + y, 0); }
  else if (method === 'right'){ terms = fx.slice(1); total = h * terms.reduce((s, y) => s + y, 0); }
  else if (method === 'mid'){ terms = fm; total = h * terms.reduce((s, y) => s + y, 0); }
  else if (method === 'trap'){ terms = fx; total = h * (fx[0] / 2 + fx.slice(1, n).reduce((s, y) => s + y, 0) + fx[n] / 2); }
  else { const odd = fx.filter((_, i) => i % 2 === 1).reduce((s, y) => s + y, 0), even = fx.filter((_, i) => i % 2 === 0 && i > 0 && i < n).reduce((s, y) => s + y, 0); total = h / 3 * (fx[0] + 4 * odd + 2 * even + fx[n]); terms = fx; }
  // the sum with its own coefficients, the middle left out when it is long
  const T = method === 'left' ? fx.slice(0, n).map((_, i) => [1, 'x', i]) : method === 'right' ? fx.slice(1).map((_, i) => [1, 'x', i + 1]) : method === 'mid' ? mid.map((_, i) => [1, 'm', i + 1]) : fx.map((_, i) => [i === 0 || i === n ? 1 : method === 'trap' ? 2 : i % 2 ? 4 : 2, 'x', i]);
  const W = T.map(([c, q, i]) => `${c === 1 ? '' : c}f(${q}${subn(i)})`), formula = `${{trap: '(h/2)', simpson: '(h/3)'}[method] || 'h'} [${(W.length > 6 ? [...W.slice(0, 3), '…', ...W.slice(-2)] : W).join(' + ')}]`;
  let exact = null; try { const q = adsimpson(F, a, b); if (isFinite(q)) exact = q; } catch (e){}
  const name = (CI.METHODS.find(m => m[0] === method) || CI.METHODS[0])[1];
  return {method, name, h, n, x, fx, mid, fm, total, formula, exact, error: exact == null ? null : total - exact, steps: [
    S1('The interval and its parts', `from a = ${fnum(a)} to b = ${fnum(b)} in n = ${n} equal parts`, `h = (b − a)/n = (${fnum(b)} − ${fnum(a)})/${n} = <b>${fnum(h)}</b>`, `xᵢ = a + i·h for i = 0, 1, …, ${n}`),
    S1(name, `the sum is ${formula}`, `= ${fnum(h)} × ${fnum(total / h)} = <b>${fnum(total)}</b>`),
    S1('Compared with the exact value', `${exact == null ? 'no exact value: the function goes to infinity inside the interval, or changes too fast there' : `the exact integral is ${fnum(exact)}`}${exact == null ? '' : `, so this sum is off by ${fnum(total - exact)}`}`)
  ]};
};
const subn = n => String(n).split('').map(d => '₀₁₂₃₄₅₆₇₈₉'[+d] || d).join('');

root.EC = root.EC || {};
root.EC.calcint = CI;
if (NODE) module.exports = CI;
})(typeof window !== 'undefined' ? window : globalThis);
