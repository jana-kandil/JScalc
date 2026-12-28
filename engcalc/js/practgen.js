/* Practice questions: new numbers for a calculator example, the right answer, and marking. No DOM; runs in Node for the tests. */
(function(root){
'use strict';
const NODE = typeof module !== 'undefined' && module.exports, X = NODE ? require('./elecmore.js') : root.EC.esolve;
const rng = seed => { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const pick = (r, L) => L[Math.floor(r() * L.length)], sig = (x, n) => +x.toPrecision(n);
// a new value close to the old one, with the same look: whole numbers stay whole
const vary = (r, x) => { if (!x) return x; const k = .65 + r() * .85; if (Number.isInteger(x) && Math.abs(x) <= 12){ const y = x + Math.floor(r() * 5) - 2; return Math.sign(y) === Math.sign(x) ? y : x; } const y = sig(x * k, 2); return Number.isInteger(x) ? Math.round(y) || x : y; };
const TOL = .02;
const shown = (it, k) => !['c', 't'].includes((it.fields.find(q => q[0] === k) || [])[3]);
// values that must not move: names, choices, and numbers tied to a standard
const FIX = new Set(['n1', 'n2', 'C', 'Mg', 'p0', 'p1', 'R0', 'fr2']);
function values(it, ex, r){
  if (it.gen) return it.gen(r, ex);
  const v = {}; it.fields.forEach(([k, , , ty]) => { const x = ex[k]; if (x == null) return;
    if (typeof x === 'number') v[k] = FIX.has(k) && it.id !== 'gibbs' ? x : vary(r, x);
    else if (Array.isArray(x) && ty === 'p' && !it.draw){ const m = sig(.7 + r() * .7, 2); v[k] = x.map(q => q.map((z, j) => j === q.length - 1 && q.length === 2 ? sig(z * m, 3) : z)); }
    else if (Array.isArray(x) && (ty === 'l' || ty === 'le')) v[k] = x.map(z => vary(r, z)); else v[k] = x; });
  return v; }
/* one question → {v, ask: the result row, ans, r: the engine's full answer} or null */
function question(it, seed, engine){
  const r = rng(seed); if (it.ask && !it.ask.length) return null;
  for (let t = 0; t < 60; t++){ const ex = pick(r, it.ex)[1]; let v, R; try { v = values(it, ex, r); const a = it.build ? it.build({...v}) : {...v}; R = it.run ? it.run(a) : engine[it.fn](a); } catch (e){ continue; }
    const given = new Set(Object.keys(v).filter(k => shown(it, k)));
    const L = it.sum.filter(s => { const a = R.ans[s[0]]; if (a == null || (it.ask && !it.ask.includes(s[0]))) return false; if (given.has(s[0]) && JSON.stringify(v[s[0]]) === JSON.stringify(a)) return false; if (typeof a === 'number') return isFinite(a) && Math.abs(a) > 1e-12 && Math.abs(a) < 1e15; if (typeof a === 'boolean') return true; return !!it.ask; });
    if (!L.length) continue; const nums = L.filter(s => typeof R.ans[s[0]] !== 'boolean'), row = pick(r, nums.length && r() < .85 ? nums : L); return {v, ask: row, ans: R.ans[row[0]], r: R}; }
  return null; }
// ---------- marking ----------
const evalN = s => { const E = NODE ? require('../vendor/math.js') : root.math; let x; try { x = E.evaluate(s.replace(/−/g, '-').replace(/×/g, '*').replace(/π/g, 'pi').replace(/√\s*(\d+)/g, 'sqrt($1)').replace(/√/g, 'sqrt').replace(/(\d|\))\s*sqrt/g, '$1*sqrt')); } catch (e){ return null; } return typeof x === 'number' ? [x, 0] : x && x.isComplex ? [x.re, x.im] : x && typeof x.re === 'number' ? [x.re, x.im] : null; };
const list = s => { let t = String(s).trim(); t = t.split(/[;\n]/).map(q => { q = q.trim(); const m = q.match(/^[([]([^()]*,[^()]*)[)\]]$/); return m ? m[1] : q.replace(/^\[|\]$/g, ''); }).join(','); const L = t.split(',').map(q => q.trim()).filter(Boolean).map(evalN); return L.length && L.every(Boolean) ? L : null; };
const close = (a, b, tol = TOL) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= Math.max(tol * Math.hypot(...b), 1e-9) + (Math.hypot(...b) < 1e-9 ? 5e-3 : 0);
function number(txt, row){ // "9.4", "9.4 mA", "4.7k", "3/8", "2e-3"
  let s = String(txt).trim().replace(/,(?=\d{3}\b)/g, '').replace(/−/g, '-'); const u = row[2]; if (u && s.toLowerCase().endsWith(u.toLowerCase())) s = s.slice(0, -u.length).trim(); if (s === '') return NaN;
  if (row[3] === 'e'){ const y = X.parseVal(s); if (isFinite(y) && /^[+-]?[\d.]+(e[+-]?\d+)?\s*[pnuµmkKMG]?$/i.test(s)) return y; } const z = evalN(s); return z && !z[1] ? z[0] : NaN; }
/* → {ok, msg}; ok null: could not be read, so it does not count */
function mark(q, txt, it){
  const [k] = q.ask, a = q.ans; if (typeof a === 'boolean') return {ok: /^(y|yes|true)$/i.test(txt.trim()) === a};
  if (!String(txt).trim()) return {ok: null, msg: 'Type an answer first.'}; if (it && it.opts && it.opts[k]) return {ok: txt === a};
  if (typeof a === 'number'){ const x = number(txt, q.ask); if (!isFinite(x)) return {ok: null, msg: 'I cannot read this as a number.'}; const t = (q.ask[5] ? Math.abs(a) : a) * (q.ask[3] === 100 ? 100 : 1); if (close([x, 0], [t, 0])) return {ok: true}; const w = x / t; return {ok: false, msg: close([-x, 0], [t, 0]) ? 'The size is right. Check the sign.' : [1e3, 1e6, 1e-3, 1e-6, 10, .1, 100, .01].some(p => Math.abs(w / p - 1) < TOL) ? 'The digits are right. Check the unit or the power of ten.' : Math.abs(w - 1) < .1 ? 'Close, but outside 2 %. Keep more digits in the middle steps.' : ''}; }
  const A = list(a), B = list(txt); if (!A) return {ok: String(txt).replace(/[\s,]+/g, '').toUpperCase() === String(a).replace(/[\s,]+/g, '').toUpperCase()}; if (!B) return {ok: null, msg: 'Write the numbers separated by commas, with ; between rows.'}; if (A.length !== B.length) return {ok: false, msg: `${A.length === 1 ? 'One number is' : A.length + ' numbers are'} needed, you wrote ${B.length}.`};
  if (it && it.any && it.any.includes(k)){ const rest = A.slice(); return {ok: B.every(b => { const i = rest.findIndex(z => close(b, z)); if (i < 0) return false; rest.splice(i, 1); return true; })}; } const bad = B.findIndex((b, i) => !close(b, A[i])); return {ok: bad < 0, msg: bad >= 0 && B.length > 1 ? `Look again at number ${bad + 1}.` : ''}; }
// ---------- circuits ----------
const CIRC = {sp: ['Series and parallel', 'seriesParallel'], mesh: ['Two meshes', 'mesh'], nodal: ['Two nodes, current sources', 'nodal'], smesh: ['Supermesh', 'mesh'], supernode: ['Supernode', 'nodal'], bridge: ['Bridge', 'mesh'], thev: ['Dependent source', 'nodal'], srct: ['Mixed sources', 'nodal'], lab: ['Lab circuit', 'nodal'], opinv: ['Inverting op-amp', 'nodal'], opnon: ['Non-inverting op-amp', 'nodal'], rcc: ['RC charging', 'transient'], rl: ['RL switching', 'transient']};
const E12 = [1, 1.2, 1.5, 2, 2.2, 3, 3.3, 4, 4.7, 5, 6, 6.8, 8], newVal = (r, s) => { const x = X.parseVal(String(s)); if (!isFinite(x) || !x) return s; const e = 10 ** Math.floor(Math.log10(Math.abs(x))), y = sig(Math.sign(x) * pick(r, E12) * e, 3), a = Math.abs(y); const p = [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'u'], [1e-9, 'n']].find(q => a >= q[0] * .999); return p ? sig(y / p[0], 6) + p[1] : String(y); };
function circuit(kind, example, seed){
  const r = rng(seed), m = CIRC[kind][1];
  for (let t = 0; t < 40; t++){ const c = example(kind); c.parts.forEach(p => { if ('RVICL'.includes(p.t) && p.val !== '') p.val = newVal(r, p.val); if (m === 'transient' && p.t === 'V') p.val = String(X.parseVal(p.val) || 5); });
    const N = X.build(c); if (N.msgs && N.msgs.length) continue; const Rs = c.parts.filter(p => p.t === 'R'); let ask, ans, txt;
    if (m === 'transient'){ const st = c.parts.find(p => p.t === 'C' || p.t === 'L'), R = X.parseVal(Rs[0].val), V = X.parseVal(c.parts.find(p => p.t === 'V').val), z = X.parseVal(st.val), cap = st.t === 'C', tau = cap ? R * z : z / R, k = pick(r, [0, 1, 2]), fin = cap ? V : V / R; if (k === 0){ ans = tau; txt = 'the time constant τ after the switch closes'; ask = ['tau', 'τ', 's', 'e']; } else if (k === 1){ const n = pick(r, [.5, 1, 1.5, 2]); ans = fin * (1 - Math.exp(-n)); const tt = X.unit(n * tau, 's'); txt = `${cap ? 'the capacitor voltage' : 'the inductor current'} at t = ${tt} (it starts from zero at t = 0)`; ask = ['x', cap ? 'v' + st.lab : 'i' + st.lab, cap ? 'V' : 'A', 'e']; } else { ans = .5 * z * fin * fin; txt = `the energy stored in ${st.lab} after a long time`; ask = ['w', 'w', 'J', 'e']; } }
    else { const S = X.mna(N); if (!S) continue; const p = pick(r, Rs), i = Math.abs(S.I[p.id]), R = X.parseVal(p.val), k = Math.floor(r() * 3); if (!isFinite(i) || i < 1e-9 || !(i * R > 1e-6)) continue; if (/^op/.test(kind)){ const o = c.parts.find(q => q.lab === 'RL'); ans = S.I[o.id] * X.parseVal(o.val); if (Math.abs(ans) > 1e3) continue; const vo = X.nodal(N, {}).R; txt = 'the size of the output voltage across RL'; ans = Math.abs(ans); if (!vo) continue; ask = ['v', '|V_o|', 'V', 'e']; } else { ans = [i, i * R, i * i * R][k]; txt = [`the size of the current in ${p.lab}`, `the size of the voltage across ${p.lab}`, `the power absorbed by ${p.lab}`][k]; ask = [['i', '|i|', 'A', 'e'], ['v', '|v|', 'V', 'e'], ['p', 'p', 'W', 'e']][k]; } }
    if (!isFinite(ans) || Math.abs(ans) < 1e-12) continue; return {c, ask, ans, txt, method: m, N}; }
  return null; }
const api = {rng, question, mark, circuit, CIRC, vary, TOL, list, number};
if (NODE) module.exports = api; else root.EC.practgen = api;
})(typeof window !== 'undefined' ? window : globalThis);
