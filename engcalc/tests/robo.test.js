// Mobile-robot kinematics vs. hand calculations from the lecture formulas (Siegwart ch. 3 and the wheeled-robot lecture).
const K = require('../js/robocalc.js');
let fail = 0, n = 0;
const near = (name, got, exp, tol = 1e-6) => { n++; if (!(Math.abs(got - exp) <= Math.abs(exp) * tol + 1e-6)){ fail++; console.log('FAIL', name, 'got', got, 'expected', exp); } };
const eq = (name, got, exp) => { n++; if (got !== exp){ fail++; console.log('FAIL', name, 'got', got, 'expected', exp); } };
// differential drive: ω(R + L/2) = V_R, ω(R − L/2) = V_L
let r = K.diffFwd({VL: 0.4, VR: 0.6, L: 0.5, T: 8}).ans;
near('v', r.v, 0.5); near('w', r.w, 0.4); near('R', r.R, 1.25);
near('arc x', r.x, 1.25 * Math.sin(3.2)); near('arc y', r.y, 1.25 * (1 - Math.cos(3.2)));
eq('straight', K.diffFwd({VL: 0.5, VR: 0.5, L: 0.5}).ans.R, Infinity);
r = K.diffFwd({VL: -0.3, VR: 0.3, L: 0.5}).ans; near('spin v', r.v, 0); near('spin R', r.R, 0); eq('spin kind', /spin/.test(r.kind), true);
r = K.diffFwd({VL: 0, VR: 0.4, L: 0.5}).ans; near('pivot R = L/2', r.R, 0.25);
r = K.diffFwd({r: 0.05, wL: 8, wR: 12, L: 0.5}).ans; near('wheel rad/s', r.v, 0.5);
// a full circle returns to the start
r = K.diffFwd({VL: 0.2, VR: 0.4, L: 0.4, T: 2 * Math.PI / 0.5}).ans; near('circle x', r.x, 0, 1e-6); near('circle y', r.y, 0, 1e-6);
// inverse
r = K.diffInv({v: 0.5, w: 0.4, L: 0.5, r: 0.05}).ans; near('VR', r.VR, 0.6); near('VL', r.VL, 0.4); near('rpm R', r.rpmR, 12 * 30 / Math.PI);
r = K.diffInv({v: 0.3, R: 1, L: 0.35}).ans; near('R→w', r.w, 0.3);
// odometry: Δs = (ΔsR + ΔsL)/2, Δθ = (ΔsR − ΔsL)/b, Δx = Δs cos(θ + Δθ/2)
r = K.odometry({b: 0.5, sL: Math.PI / 4, sR: Math.PI / 2}).ans;
near('odo th', r.th, 90); near('odo x', r.x, 3 * Math.PI / 8 * Math.cos(Math.PI / 4)); near('odo y', r.y, 3 * Math.PI / 8 * Math.sin(Math.PI / 4));
r = K.odometry({b: 0.5, moves: [[1, 1], [0, Math.PI / 4], [1, 1], [0, Math.PI / 4], [1, 1], [0, Math.PI / 4], [1, 1], [0, Math.PI / 4]]}).ans; near('square closes θ', Math.abs(r.th), 0, 1e-6);
r = K.odometry({b: 0.3, moves: [[360, 360]], ticks: 360, r: 0.05}).ans; near('ticks', r.x, 2 * Math.PI * 0.05);
// tricycle: θ̇ = v sin α / d ; R = d / tan α
r = K.tricycle({v: 1, alpha: 30, d: 1}).ans; near('tri w', r.w, 0.5); near('tri R', r.R, Math.sqrt(3)); near('tri vx', r.vx, Math.sqrt(3) / 2);
// Ackermann: cot θo − cot θi = d/l
r = K.ackermann({d: 1.5, l: 2.5, R: 6}).ans; near('ack chk', r.chk, 0.6); near('ack ti', r.ti, Math.atan(2.5 / 5.25) * 180 / Math.PI); near('ack to', r.to, Math.atan(2.5 / 6.75) * 180 / Math.PI);
let r2 = K.ackermann({d: 1.5, l: 2.5, ti: r.ti}).ans; near('ack from θi', r2.R, 6);
r2 = K.ackermann({d: 1.5, l: 2.5, to: r.to}).ans; near('ack from θo', r2.R, 6);
// car-like: θ̇ = u1 tan φ / l, R_min = l / tan φmax; constant φ ⇒ circle of radius R
r = K.carlike({u1: 1, phi: 20, l: 2.5, phiMax: 35, T: 3}).ans; near('car w', r.w, Math.tan(20 * Math.PI / 180) / 2.5); near('car Rmin', r.Rmin, 2.5 / Math.tan(35 * Math.PI / 180));
const Rc = 2.5 / Math.tan(20 * Math.PI / 180), th = 3 / Rc; near('car x', r.x, Rc * Math.sin(th), 1e-5); near('car y', r.y, Rc * (1 - Math.cos(th)), 1e-5);
// non-holonomic constraint ẋ sinθ − ẏ cosθ = 0 along the integrated path
{ const p = K.carlike({u1: 2, phi: 15, u2: -6, l: 2.5, phiMax: 30, T: 5}).path; let worst = 0;
  for (let i = 1; i < p.length; i++){ const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], t = (p[i][2] + p[i - 1][2]) / 2; worst = Math.max(worst, Math.abs(dx * Math.sin(t) - dy * Math.cos(t))); }
  n++; if (worst > 1e-4){ fail++; console.log('FAIL non-holonomic', worst); } }
// wheel control: Vw = VB + Ω × r
r = K.wheelCtrl({vx: 1, vy: 0, w: 0.5, wheels: [[0.2, 0.2]]});
near('wc beta', r.ans.b1, Math.atan2(0.1, 0.9) * 180 / Math.PI); near('wc speed', r.ans.s1, Math.hypot(0.9, 0.1)); near('wc icr', r.ans.icry, 2);
// every wheel axis passes through the ICR: the wheel velocity is perpendicular to (wheel − ICR)
r = K.wheelCtrl({vx: 0.3, vy: 0.1, w: 0.6, wheels: [[0.3, 0], [-0.15, 0.26], [-0.15, -0.26]]});
r.rows.forEach((q, i) => near('icr ⟂ ' + i, (q.px - r.icr[0]) * q.vx + (q.py - r.icr[1]) * q.vy, 0));
// mobility / steerability / maneuverability (Siegwart Fig. 3.14 and section 3.3)
const exp = {diff: [2, 0, 2], tri: [1, 1, 2], car: [1, 1, 2], bike: [1, 1, 2], twosteer: [1, 2, 3], omnisteer: [2, 1, 3], synchro: [1, 1, 2], omni3: [3, 0, 3], omni4: [3, 0, 3], ball: [3, 0, 3], cart: [1, 0, 1], stuck: [0, 0, 0]};
for (const [k, [dm, ds, dM]] of Object.entries(exp)){ const a = K.mobility({wheels: K.ROBOTS[k].wheels}).ans; eq(k + ' δm', a.dm, dm); eq(k + ' δs', a.ds, ds); eq(k + ' δM', a.dM, dM); }
eq('omni holonomic', K.mobility({wheels: K.ROBOTS.omni3.wheels}).ans.holo, true);
eq('diff non-holonomic', K.mobility({wheels: K.ROBOTS.diff.wheels}).ans.holo, false);
eq('rank', K.rank([[1, 0, 0], [2, 0, 0], [0, 1, 1]]), 2);
// omni: forward motion ⇒ wheel speeds −sinγ·vx, sum zero; pure rotation ⇒ all equal L·ω
r = K.omni3({vx: 1, vy: 0, w: 0, L: 0.2}).ans; near('omni sum', r.v1 + r.v2 + r.v3, 0); near('omni v2', r.v2, -Math.sin(2 * Math.PI / 3));
r = K.omni3({vx: 0, vy: 0, w: 2, L: 0.2}).ans; near('omni spin', r.v1, 0.4); near('omni spin3', r.v3, 0.4);
// synchro: constant steering rate ⇒ circle radius v/ω
r = K.synchro({v: 1, w: 10, T: 9}).ans; near('synchro phi', r.phi, 90, 1e-9);
console.log(`${n - fail}/${n} robot checks passed`);
process.exit(fail ? 1 : 0);
