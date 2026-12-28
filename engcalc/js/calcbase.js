/* Shared helpers for the formula calculators (Materials, Mechatronics, Electrical, Machine design additions).
   No DOM. A calculator is {id, name, fields, sum, ex, run(v) → {ans, steps, svg}}; run in Node for the tests.
   Field types: n number (default) · e number with SI prefix (4.7k, 10u) · l list · p rows · t text · s:a|b select · c checkbox */
(function(root){
'use strict';
const NODE = typeof module !== 'undefined' && module.exports, M = NODE ? require('./mechcalc.js') : root.EC.mechcalc, X = NODE ? require('./elecsolve.js') : root.EC.esolve;
const f = M.f, {unit} = X, PI = Math.PI, rad = d => d * PI / 180, deg = r => r * 180 / PI;
const step = (t, ...l) => [t, l.flat().filter(Boolean)];
const fail = m => { throw new Error(m); };
const has = x => typeof x === 'number' && isFinite(x);
// need(v, {F: 'force F'}) — every listed field must hold a number; pos: also > 0
const need = (v, names, pos = true) => Object.entries(names).forEach(([k, n]) => { if (!has(v[k])) fail(`Enter ${n}.`); if (pos && !(v[k] > 0)) fail(`${n[0].toUpperCase() + n.slice(1)} must be greater than zero.`); });
const table = (head, rows) => `<table class="t rt"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
/* line plot: S = [{f: x → y | pts: [[x, y]], c: css colour, dash, dots}], o = {x: [a, b], y: [lo, hi], xl, yl, xu, yu, logx, marks: [{x, y, t}], h: [horizontal lines]} */
function plot(S, o = {}){
  const W = 360, H = 210, L = 54, R = 14, T = 16, B = 34, n = 240; let [a, b] = o.x || [Infinity, -Infinity];
  if (!o.x) S.forEach(s => (s.pts || []).forEach(p => { a = Math.min(a, p[0]); b = Math.max(b, p[0]); })); if (!(b > a)) b = a + 1;
  const D = S.map(s => s.pts || Array.from({length: n + 1}, (_, k) => { const x = o.logx ? a * (b / a) ** (k / n) : a + (b - a) * k / n; return [x, s.f(x)]; })).map(p => p.filter(q => isFinite(q[0]) && isFinite(q[1]) && (!o.logx || q[0] > 0)));
  let lo = Infinity, hi = -Infinity; D.flat().concat((o.marks || []).map(m => [m.x, m.y]), (o.h || []).map(h => [a, h.y])).forEach(q => { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); }); if (o.y) [lo, hi] = o.y; if (!isFinite(lo)) return ''; if (!o.y){ if (lo > 0 && lo < hi * .6) lo = 0; if (hi === lo) hi = lo + 1; hi += (hi - lo) * .06; }
  const X0 = x => L + (W - L - R) * (o.logx ? Math.log(x / a) / Math.log(b / a) : (x - a) / (b - a)), Y = y => T + (H - T - B) * (hi - Math.max(lo, Math.min(hi, y))) / (hi - lo), tx = (x, y, s, an = 'middle') => ((s = String(s).replace(/_(\w+)/g, '$1')), 0) || `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${an}">${s}</text>`;
  const lg = S.some(q => q.n), L_ = (i, k) => 16 + i * (W - 24) / k;
  const st = (() => { const r = (hi - lo) / 4, p = 10 ** Math.floor(Math.log10(r)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= r) || p * 10; })(), ys = []; for (let y = Math.ceil(lo / st) * st; y <= hi + 1e-12; y += st) ys.push(Math.abs(y) < st * 1e-9 ? 0 : y);
  const xs = []; if (o.logx) for (let d = Math.ceil(Math.log10(a) - 1e-9); d <= Math.log10(b) + 1e-9; d++) xs.push(10 ** d); else { const r = (b - a) / 4, p = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= r); for (let x = Math.ceil(a / s - 1e-9) * s; x <= b + 1e-9 * s; x += s) xs.push(Math.abs(x) < s * 1e-9 ? 0 : x); }
  return `<svg class="mfig cplot" viewBox="0 0 ${W} ${H + (lg ? 20 : 0)}" role="img" aria-label="${o.yl || 'plot'} against ${o.xl || 'x'}"><path d="${ys.map(y => `M${L} ${Y(y).toFixed(1)}H${W - R}`).join('')}" fill="none" stroke="var(--line)"/><path d="M${L} ${T}V${H - B}H${W - R}" fill="none" stroke="var(--ink)" stroke-width="1.2"/>` +
    ys.map(y => tx(L - 5, Y(y) + 4, f(y, 3), 'end')).join('') + xs.map(x => tx(X0(x), H - B + 14, o.logx && (x >= 1e4 || x < 1e-2) ? '10<tspan baseline-shift="super" font-size="8">' + Math.round(Math.log10(x)) + '</tspan>' : f(x, 3))).join('') + tx((L + W - R) / 2, H - 4, (o.xl || '') + (o.xu ? ` (${o.xu})` : '')) + tx(4, 11, (o.yl || '') + (o.yu ? ` (${o.yu})` : ''), 'start') +
    (o.h || []).map(h => `<path d="M${L} ${Y(h.y)}H${W - R}" stroke="var(--mut)" stroke-dasharray="4 4" fill="none"/>${h.t ? tx(W - R, Y(h.y) - 4, h.t, 'end') : ''}`).join('') +
    D.map((p, i) => p.length ? `<path d="${p.map((q, k) => (k ? 'L' : 'M') + X0(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('')}" fill="none" stroke="${S[i].c || 'var(--acc)'}" stroke-width="2"${S[i].dash ? ' stroke-dasharray="6 4"' : ''}/>` + (S[i].dots ? p.map(q => `<circle cx="${X0(q[0]).toFixed(1)}" cy="${Y(q[1]).toFixed(1)}" r="2.6" fill="${S[i].c || 'var(--acc)'}"/>`).join('') : '') : '').join('') +
    (o.marks || []).map(m => { const x = X0(m.x), e = x > W * .68; return `<circle cx="${x.toFixed(1)}" cy="${Y(m.y).toFixed(1)}" r="4" fill="var(--ink)"/>${tx(x + (e ? -8 : 8), Y(m.y) + (m.d || -7), m.t, e ? 'end' : 'start')}`; }).join('') + S.filter(q => q.n).map((q, i, L) => `<path d="M${L_(i, L.length)} ${H + 8}h16" stroke="${q.c || 'var(--acc)'}" stroke-width="2.4"${q.dash ? ' stroke-dasharray="5 3"' : ''} fill="none"/>${tx(L_(i, L.length) + 20, H + 12, q.n, 'start').replace('<text', '<text font-size="9.5"')}`).join('') + '</svg>';
}
const fit = pts => { const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n, sxx = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0), m = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / sxx, c = my - m * mx, ss = pts.reduce((s, p) => s + (p[1] - my) ** 2, 0), r2 = ss ? 1 - pts.reduce((s, p) => s + (p[1] - m * p[0] - c) ** 2, 0) / ss : 1; return {m, c, r2}; };
const interp = (T, x, i, j) => { const S = T.filter(r => r[i] != null && r[j] != null).sort((a, b) => a[i] - b[i]); if (!S.length || x < S[0][i] - 1e-9 || x > S[S.length - 1][i] + 1e-9) return NaN; for (let k = 1; k < S.length; k++) if (x <= S[k][i] + 1e-9) return S[k - 1][j] + (S[k][j] - S[k - 1][j]) * (x - S[k - 1][i]) / (S[k][i] - S[k - 1][i]); return S[0][j]; };
const api = {f, unit, PI, rad, deg, step, fail, has, need, table, plot, fit, interp, M, X};
if (NODE) module.exports = api; else root.EC.cb = api;
})(typeof window !== 'undefined' ? window : globalThis);
