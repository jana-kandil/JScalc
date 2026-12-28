/* Linear algebra: random matrices against definitions (products, inverses, null spaces, eigenvectors), plus Practice question marking. */
const L = require('../js/linalg.js'), G = require('../js/practgen.js'), r = G.rng(77);
let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c){ bad++; if (bad < 25) console.log('FAIL', m); } };
const I = {}; for (const t of Object.values(L.P)) for (const i of t.items) I[i.id] = i;
const run = (id, v) => I[id].run(JSON.parse(JSON.stringify(v))).ans, nums = s => (G.list(s) || []).map(z => z[0]);
const ri = (a, b) => a + Math.floor(r() * (b - a + 1)), rm = (a, b, k = 5) => Array.from({length: a}, () => Array.from({length: b}, () => ri(-k, k)));
const mul = (A, B) => A.map(q => B[0].map((_, j) => q.reduce((s, x, k) => s + x * B[k][j], 0))), shape = (a, m) => Array.from({length: a.length / m}, (_, i) => a.slice(i * m, i * m + m));
const same = (A, B, t = 1e-6) => A.length === B.length && A.every((q, i) => q.length === B[i].length && q.every((x, j) => Math.abs(x - B[i][j]) <= t * (1 + Math.abs(B[i][j])))), id = m => Array.from({length: m}, (_, i) => Array.from({length: m}, (_, j) => +(i === j)));
const det = M => M.length === 1 ? M[0][0] : M[0].reduce((s, x, j) => s + (j % 2 ? -1 : 1) * x * det(M.slice(1).map(q => q.filter((_, k) => k !== j))), 0);
const refuse = (id0, v, m) => { try { run(id0, v); ok(false, m + ' should be refused'); } catch (e){ ok(e.message.length > 8 && !/undefined|not a function|Cannot|BigInt/.test(e.message), m + ': ' + e.message); } };
for (const i of Object.values(I)) for (const [l, v] of i.ex){ const q = i.run(JSON.parse(JSON.stringify(v))); ok(q.steps.length && !/NaN|undefined|\[object/.test(JSON.stringify(q.steps)), i.id + ' example ' + l); }
for (let t = 0; t < 120; t++){
  const m = ri(2, 4), A = rm(m, m), d = det(A), x = Array.from({length: m}, () => [ri(-4, 5)]), b = mul(A, x);
  for (const how of ['expansion (cofactors)', 'row reduction']) ok(Math.abs(nums(run('det', {how, A}).det)[0] - d) < 1e-9, `det ${how} ${JSON.stringify(A)}`);
  if (d){ for (const how of ['elimination (A | I)', 'adjoint matrix']) ok(same(mul(A, shape(nums(run('inv', {how, A}).show), m)), id(m)), `A·A⁻¹ ${how} ${JSON.stringify(A)}`);
    for (const how of ['Gauss–Jordan', 'Gauss + back substitution', 'Cramer']) ok(same([nums(run('solve', {how, A: A.map((q, i) => q.concat(b[i]))}).x)], [x.map(q => q[0])]), `solve ${how}`);
    try { for (const how of ['Doolittle', 'Crout']){ const a = run('lu', {how, A, b}); const P = mul(shape(nums(a.L), m), shape(nums(a.U), m)); ok(same(P.slice().sort(), A.slice().sort()) || same(P.map(String).sort().map(q => q.split(',').map(Number)), A.map(String).sort().map(q => q.split(',').map(Number)), 1e-6), `LU ${how} ${JSON.stringify(A)}`); ok(same([nums(a.x)], [x.map(q => q[0])]), 'LU solution'); } } catch (e){ ok(/pivot|zero/i.test(e.message), 'LU refusal: ' + e.message); } }
  const B = rm(3, 4, 3); if (t % 2) B[2] = B[0].map((z, j) => z - 2 * B[1][j]); const a = run('nul', {A: B}); ok(+a.rank + +a.nul === 4, 'rank–nullity');
  if (+a.nul) for (const v of shape(nums(a.basis), 4)) ok(v.some(Boolean) && mul(B, v.map(z => [z])).every(q => Math.abs(q[0]) < 1e-9), 'null vector ' + a.basis);
  const E = rm(2, 2, 4), e = run('eig', {A: E}); const z = G.list(e.vals) || []; if (z.length === 2){ ok(Math.abs(z[0][0] + z[1][0] - E[0][0] - E[1][1]) < 1e-2, 'trace = Σλ ' + e.vals); ok(Math.abs(z[0][0] * z[1][0] - z[0][1] * z[1][1] - det(E)) < .02 * (1 + Math.abs(det(E))), 'det = Πλ ' + JSON.stringify(E) + e.vals); }
  const k = ri(2, 4); let K = E; for (let j = 1; j < k; j++) K = mul(K, E); try { const Pk = nums(run('pow', {A: E, k}).Ak); if (Pk.length === 4) ok(same(shape(Pk, 2), K, 1e-2), `A^${k} ${JSON.stringify(E)}`); } catch (er){ ok(/diagonal/i.test(er.message), 'pow refusal ' + er.message); }
}
let ty = {}; for (let s = 1; s < 80; s++){ const q = G.question(I.solve, s); ty[q.r.ans.type] = 1; } ok(Object.keys(ty).length === 3, 'practice makes all three kinds of system: ' + Object.keys(ty));
ok(run('inv', {how: 'elimination (A | I)', A: [[1, 2], [2, 4]]}).ex === false, 'a singular matrix has no inverse'); refuse('det', {how: 'row reduction', A: [[1, 2, 3], [4, 5, 6]]}, 'non-square det'); refuse('mar', {how: 'row', A: [[.5, .6], [.5, .5]], x0: [1, 0], k: 2}, 'rows that do not add to 1');
// marking
const row = ['i', 'I', 'A', 'e'], q1 = {ask: row, ans: .0047}; for (const s of ['4.7m', '4.7 mA', '0.0047', '4.7e-3', '4.72m']) ok(G.mark(q1, s).ok === true, 'accept ' + s); for (const s of ['4.7', '5.2m', '-4.7m']) ok(G.mark(q1, s).ok === false, 'reject ' + s); ok(/unit|power/.test(G.mark(q1, '4.7').msg), 'power-of-ten hint'); ok(/sign/.test(G.mark(q1, '-4.7m').msg), 'sign hint'); for (const s of ['', 'abc', '4..7']) ok(G.mark(q1, s).ok === null, 'unreadable: ' + s);
const q2 = {ask: ['vals', 'λ', '', 1], ans: '5, 2'}; ok(G.mark(q2, '2, 5', I.eig).ok && !G.mark(q2, '2, 2', I.eig).ok && G.mark(q2, '5', I.eig).ok === false, 'eigenvalues in any order'); ok(G.mark({ask: ['x', 'x', '', 1], ans: '(2, 3, −1/2)'}, '2, 3, -0.5').ok, 'fraction or decimal'); ok(G.mark({ask: ['x'], ans: '1, 2; 3, 4'}, '[1,2;3,4]').ok, 'matrix with brackets');
// every calculator: a question is always answerable by its own answer
for (const f of ['calc-materials', 'calc-mecha', 'calc-electric', 'linalg']) for (const t of Object.values(require(`../js/${f}.js`).P)) for (const i of t.items){ if (i.ask && !i.ask.length || ['classes', 'hb', 'pin'].includes(i.id)) continue; for (let s = 1; s <= 25; s++){ const q = G.question(i, s * 7919); if (!q){ ok(false, `no question for ${i.id}`); continue; } const a = q.ans, T = typeof a === 'boolean' ? (a ? 'yes' : 'no') : typeof a === 'number' ? String((q.ask[5] ? Math.abs(a) : a) * (q.ask[3] === 100 ? 100 : 1)) : a; ok(G.mark(q, T, i).ok === true, `${i.id} marks its own answer: ${T}`); } }
console.log(`linalg ${n - bad}/${n} ok`); process.exit(bad ? 1 : 0);
