/* Mobile-robot kinematics engine (course: Mobile Robots — Siegwart "Mobile Robot Kinematics" and the
   wheeled-robot lecture: differential drive, tricycle, Ackermann, car-like, synchro and omni drives).
   Pure functions: every solver returns {ans:{...}, steps:[[title, [lines...]]], path?:[[x,y,θ]...]}.
   Units: m, s, m/s, rad/s; angles are given and shown in degrees. Browser: EC.robocalc; Node: require. */
(function(root){
'use strict';
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const f = (x, s = 4) => {
  if (typeof x !== 'number') return String(x);
  if (!isFinite(x)) return x > 0 ? '∞' : x < 0 ? '−∞' : 'undefined';
  if (Math.abs(x) < 1e-12) return '0';
  const a = Math.abs(x);
  const t = a >= 1e5 || a < 1e-3 ? x.toExponential(s - 1).replace(/e\+?/, '×10^') : String(+x.toPrecision(s));
  return t.replace(/^-/, '−');
};
const need = (o, ks) => { for (const k of ks) if (typeof o[k] !== 'number' || !isFinite(o[k])) throw new Error(`Enter ${k}`); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const deg = a => f(a * R2D) + '°';

// exact pose update for a constant (v, ω) over dt: an arc of radius v/ω, or a straight line
function arc(x, y, th, v, w, dt){
  if (Math.abs(w) < 1e-12) return [x + v * dt * Math.cos(th), y + v * dt * Math.sin(th), th];
  const R = v / w, th2 = th + w * dt;
  return [x + R * (Math.sin(th2) - Math.sin(th)), y - R * (Math.cos(th2) - Math.cos(th)), th2];
}
// samples of the path for (v, ω) over T seconds starting at (x0, y0, θ0)
function trace(v, w, T, x0 = 0, y0 = 0, th0 = 0, n = 120){
  const out = [[x0, y0, th0]]; let p = [x0, y0, th0];
  for (let i = 1; i <= n; i++){ p = arc(x0, y0, th0, v, w, T * i / n); out.push(p); }
  return out;
}
// general ẋ = g(x) integrator (RK4) for models whose θ̇ depends on more than v and ω
function rk4(fn, s0, T, n = 200){
  const h = T / n, out = [s0.slice()]; let s = s0.slice();
  const add = (a, b, k) => a.map((x, i) => x + b[i] * k);
  for (let i = 0; i < n; i++){
    const k1 = fn(s), k2 = fn(add(s, k1, h / 2)), k3 = fn(add(s, k2, h / 2)), k4 = fn(add(s, k3, h));
    s = s.map((x, j) => x + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
    out.push(s.slice());
  }
  return out;
}

const K = {};

// ---------- differential drive, forward: wheel speeds → body motion ----------
// lecture: ω(R + L/2) = V_R, ω(R − L/2) = V_L  ⇒  ω = (V_R − V_L)/L, R = (L/2)(V_R + V_L)/(V_R − V_L), v = ωR = (V_R + V_L)/2
K.diffFwd = a => {
  let {VL, VR} = a; const {L} = a;
  if (a.r != null && a.wL != null && a.wR != null){ VL = a.r * a.wL; VR = a.r * a.wR; }
  need({VL, VR, L}, ['VL', 'VR', 'L']); if (L <= 0) throw new Error('Wheel separation L must be positive');
  const v = (VR + VL) / 2, w = (VR - VL) / L, R = Math.abs(VR - VL) < 1e-12 ? Infinity : (L / 2) * (VR + VL) / (VR - VL);
  const T = a.T || 5, th0 = (a.th0 || 0) * D2R;
  const path = trace(v, w, T, a.x0 || 0, a.y0 || 0, th0);
  const end = path[path.length - 1];
  const kind = Math.abs(VR - VL) < 1e-12 ? (Math.abs(v) < 1e-12 ? 'standing still' : 'straight line (V_R = V_L)') : Math.abs(VR + VL) < 1e-12 ? 'spin in place about the midpoint (V_R = −V_L)' : Math.abs(VL) < 1e-12 || Math.abs(VR) < 1e-12 ? 'pivot about one wheel' : (w > 0 ? 'curve to the left' : 'curve to the right');
  const steps = [
    a.r != null && a.wL != null ? ['Wheel rim speeds', [`V_L = r·φ̇_L = ${f(a.r)} × ${f(a.wL)} = <b>${f(VL)} m/s</b>`, `V_R = r·φ̇_R = ${f(a.r)} × ${f(a.wR)} = <b>${f(VR)} m/s</b>`]] : null,
    ['Rotation about the ICR', ['ω (R + L/2) = V_R  and  ω (R − L/2) = V_L', `ω = (V_R − V_L) / L = (${f(VR)} − ${f(VL)}) / ${f(L)} = <b>${f(w)} rad/s</b> (${f(w * R2D)} °/s)`]],
    ['Radius to the ICR', [isFinite(R) ? `R = (L/2)·(V_R + V_L)/(V_R − V_L) = ${f(L / 2)} × ${f(VR + VL)} / ${f(VR - VL)} = <b>${f(R)} m</b>` : 'V_R = V_L ⇒ R = ∞ (the ICR is at infinity: straight-line motion)']],
    ['Forward speed', [`v = ω·R = (V_R + V_L)/2 = <b>${f(v)} m/s</b>`, `Motion: <b>${kind}</b>`]],
    ['Kinematic model (world frame)', ['ẋ = v cos θ,  ẏ = v sin θ,  θ̇ = ω', `ICR = (x − R sin θ, y + R cos θ) = ${isFinite(R) ? `(${f((a.x0 || 0) - R * Math.sin(th0))}, ${f((a.y0 || 0) + R * Math.cos(th0))}) m` : 'at infinity'}`,
      `After ${f(T)} s: x = <b>${f(end[0])} m</b>, y = <b>${f(end[1])} m</b>, θ = <b>${deg(wrap(end[2]))}</b>`]]
  ].filter(Boolean);
  return {ans: {v, w, wdeg: w * R2D, R, kind, x: end[0], y: end[1], th: wrap(end[2]) * R2D, VL, VR}, steps, path, icr: isFinite(R) ? [(a.x0 || 0) - R * Math.sin(th0), (a.y0 || 0) + R * Math.cos(th0)] : null};
};

// ---------- differential drive, inverse: wanted v and ω (or R) → wheel speeds ----------
K.diffInv = a => {
  const {L} = a; let {v, w} = a;
  if (a.R != null && w == null && v != null) w = Math.abs(a.R) < 1e-12 ? NaN : v / a.R;
  need({v, w, L}, ['v', 'w', 'L']);
  const VR = v + w * L / 2, VL = v - w * L / 2;
  const steps = [['Wheel speeds', ['V_R = v + ωL/2,  V_L = v − ωL/2', `V_R = ${f(v)} + ${f(w)} × ${f(L)}/2 = <b>${f(VR)} m/s</b>`, `V_L = ${f(v)} − ${f(w)} × ${f(L)}/2 = <b>${f(VL)} m/s</b>`]]];
  const ans = {VR, VL, w, R: Math.abs(w) < 1e-12 ? Infinity : v / w};
  if (a.r){ ans.wR = VR / a.r; ans.wL = VL / a.r; ans.rpmR = ans.wR * 30 / Math.PI; ans.rpmL = ans.wL * 30 / Math.PI;
    steps.push(['Wheel angular speeds', [`φ̇ = V / r:  φ̇_R = <b>${f(ans.wR)} rad/s</b> (${f(ans.rpmR)} rpm),  φ̇_L = <b>${f(ans.wL)} rad/s</b> (${f(ans.rpmL)} rpm)`]]); }
  const T = a.T || 5, path = trace(v, w, T, 0, 0, 0);
  return {ans, steps, path};
};

// ---------- wheel odometry (Siegwart): encoder distances → new pose ----------
// Δs = (Δs_R + Δs_L)/2, Δθ = (Δs_R − Δs_L)/b, Δx = Δs cos(θ + Δθ/2), Δy = Δs sin(θ + Δθ/2)
K.odometry = a => {
  const b = a.b; need({b}, ['b']); if (b <= 0) throw new Error('Wheel base b must be positive');
  let moves = a.moves; if (!moves || !moves.length){ need(a, ['sL', 'sR']); moves = [[a.sL, a.sR]]; }
  if (a.ticks){ const k = 2 * Math.PI * (a.r || 0) / a.ticks; if (!a.r) throw new Error('Give the wheel radius r to turn ticks into metres'); moves = moves.map(([l, r]) => [l * k, r * k]); }
  let x = a.x0 || 0, y = a.y0 || 0, th = (a.th0 || 0) * D2R;
  const path = [[x, y, th]], lines = [];
  moves.forEach(([sL, sR], i) => {
    const ds = (sR + sL) / 2, dth = (sR - sL) / b, mid = th + dth / 2;
    const dx = ds * Math.cos(mid), dy = ds * Math.sin(mid);
    // draw the true arc between the samples for the picture
    const n = 16, w = dth, x1 = x, y1 = y, t1 = th;
    for (let k = 1; k <= n; k++) path.push(arc(x1, y1, t1, ds, w, k / n));
    x += dx; y += dy; th += dth;
    if (i < 8) lines.push(`Step ${i + 1}: Δs_L = ${f(sL)}, Δs_R = ${f(sR)} ⇒ Δs = ${f(ds)} m, Δθ = ${f(dth)} rad (${deg(dth)}), Δx = ${f(dx)}, Δy = ${f(dy)} ⇒ (x, y, θ) = (${f(x)}, ${f(y)}, ${deg(wrap(th))})`);
  });
  if (moves.length > 8) lines.push(`… ${moves.length - 8} more steps`);
  const steps = [
    a.ticks ? ['Ticks to distance', [`Δs = 2π r · ticks / N = 2π × ${f(a.r)} × ticks / ${f(a.ticks)} = ${f(2 * Math.PI * a.r / a.ticks)} m per tick`]] : null,
    ['Odometry equations', ['Δs = (Δs_R + Δs_L)/2,  Δθ = (Δs_R − Δs_L)/b', 'p′ = p + [Δs cos(θ + Δθ/2),  Δs sin(θ + Δθ/2),  Δθ]ᵀ']],
    ['Integration', lines],
    ['Final pose', [`x = <b>${f(x)} m</b>, y = <b>${f(y)} m</b>, θ = <b>${deg(wrap(th))}</b>`, 'Errors (wheel slip, unequal wheel diameters, uncertain b) grow without bound: odometry must be corrected by other sensors.']]
  ].filter(Boolean);
  return {ans: {x, y, th: wrap(th) * R2D, n: moves.length, dist: moves.reduce((s, [l, r]) => s + Math.abs(l + r) / 2, 0)}, steps, path};
};

// ---------- tricycle (front wheel steered and driven; the lecture's model) ----------
// ẋ = v cos α cos θ,  ẏ = v cos α sin θ,  θ̇ = (v/d) sin α ; ICR on the rear axle at R = d / tan α
K.tricycle = a => {
  need(a, ['v', 'alpha', 'd']); const al = a.alpha * D2R, {v, d} = a;
  const vx = v * Math.cos(al), w = v * Math.sin(al) / d, R = Math.abs(Math.tan(al)) < 1e-12 ? Infinity : d / Math.tan(al);
  const T = a.T || 5, path = trace(vx, w, T, 0, 0, 0), end = path[path.length - 1];
  return {ans: {vx, w, wdeg: w * R2D, R, Rf: isFinite(R) ? d / Math.sin(al) : Infinity, x: end[0], y: end[1], th: wrap(end[2]) * R2D}, path,
    steps: [['Model', ['ẋ = v cos α cos θ,  ẏ = v cos α sin θ,  θ̇ = (v/d) sin α']],
      ['Body speeds', [`forward speed v cos α = ${f(v)} × cos ${f(a.alpha)}° = <b>${f(vx)} m/s</b>`, `θ̇ = v sin α / d = ${f(v)} × sin ${f(a.alpha)}° / ${f(d)} = <b>${f(w)} rad/s</b>`]],
      ['ICR', [isFinite(R) ? `The ICR lies on the rear axle: R = d / tan α = <b>${f(R)} m</b> from the rear midpoint (${f(d / Math.sin(al))} m from the front wheel)` : 'α = 0 ⇒ straight line']],
      ['Pose after ' + f(T) + ' s', [`x = <b>${f(end[0])} m</b>, y = <b>${f(end[1])} m</b>, θ = <b>${deg(wrap(end[2]))}</b>`]]]};
};

// ---------- Ackermann steering: the two front wheel angles ----------
// cot θ_o − cot θ_i = d / l  (d = track width between the kingpins, l = wheelbase)
K.ackermann = a => {
  need(a, ['d', 'l']); const {d, l} = a; let R = a.R, ti, to;
  if (R == null && a.ti != null){ ti = a.ti * D2R; R = l / Math.tan(ti) + d / 2; }
  if (R == null && a.to != null){ to = a.to * D2R; R = l / Math.tan(to) - d / 2; }
  if (R == null) throw new Error('Give the turning radius R, or the inner or outer wheel angle');
  if (R <= d / 2) throw new Error('R must be larger than half the track width');
  ti = Math.atan(l / (R - d / 2)); to = Math.atan(l / (R + d / 2));
  const tc = Math.atan(l / R);
  const chk = 1 / Math.tan(to) - 1 / Math.tan(ti);
  return {ans: {R, ti: ti * R2D, to: to * R2D, tc: tc * R2D, diff: (ti - to) * R2D, chk, dl: d / l, Rmax: Math.hypot(R + d / 2, l)},
    steps: [['Geometry', ['The axes of all four wheels meet at one ICR on the rear-axle line, a distance R from the car centre line.', 'tan θ_i = l / (R − d/2),  tan θ_o = l / (R + d/2)']],
      ['Wheel angles', [`θ_i (inner) = atan(${f(l)} / ${f(R - d / 2)}) = <b>${deg(ti)}</b>`, `θ_o (outer) = atan(${f(l)} / ${f(R + d / 2)}) = <b>${deg(to)}</b>`, `Equivalent bicycle (centre) angle θ = atan(l/R) = ${deg(tc)}`]],
      ['Ackermann condition', [`cot θ_o − cot θ_i = ${f(1 / Math.tan(to))} − ${f(1 / Math.tan(ti))} = <b>${f(chk)}</b> = d / l = ${f(d / l)} ✓`]],
      ['Swept circle', [`Outer front wheel runs on radius √((R + d/2)² + l²) = <b>${f(Math.hypot(R + d / 2, l))} m</b>`]]]};
};

// ---------- car-like (bicycle) model with steering-rate input ----------
// ẋ = u₁ cos θ, ẏ = u₁ sin θ, θ̇ = (u₁/l) tan φ, φ̇ = u₂ ; non-holonomic: ẋ sin θ − ẏ cos θ = 0
K.carlike = a => {
  need(a, ['u1', 'phi', 'l']); const {u1, l} = a, phi0 = a.phi * D2R, u2 = (a.u2 || 0) * D2R, T = a.T || 5;
  const pmax = (a.phiMax || 89) * D2R;
  const out = rk4(s => { const p = Math.max(-pmax, Math.min(pmax, s[3])); return [u1 * Math.cos(s[2]), u1 * Math.sin(s[2]), u1 / l * Math.tan(p), Math.abs(s[3]) >= pmax && Math.sign(u2) === Math.sign(s[3]) ? 0 : u2]; }, [0, 0, 0, phi0], T, 240);
  const end = out[out.length - 1], w0 = u1 / l * Math.tan(phi0), R = Math.abs(Math.tan(phi0)) < 1e-12 ? Infinity : l / Math.tan(phi0);
  const Rmin = a.phiMax ? l / Math.tan(a.phiMax * D2R) : null;
  const ans = {w: w0, wdeg: w0 * R2D, R, x: end[0], y: end[1], th: wrap(end[2]) * R2D, phiEnd: end[3] * R2D};
  if (Rmin != null) ans.Rmin = Rmin;
  return {ans, path: out.map(s => [s[0], s[1], s[2]]),
    steps: [['Model (rear-axle midpoint)', ['ẋ = u₁ cos θ,  ẏ = u₁ sin θ,  θ̇ = (u₁ / l) tan φ,  φ̇ = u₂', 'Non-holonomic constraint (no sideways slip): ẋ sin θ − ẏ cos θ = 0']],
      ['At the start', [`θ̇ = u₁ tan φ / l = ${f(u1)} × tan ${f(a.phi)}° / ${f(l)} = <b>${f(w0)} rad/s</b>`, isFinite(R) ? `Turning radius R = l / tan φ = <b>${f(R)} m</b>` : 'φ = 0 ⇒ straight line']],
      Rmin != null ? ['Minimum turning radius', [`R_min = l / tan φ_max = ${f(l)} / tan ${f(a.phiMax)}° = <b>${f(Rmin)} m</b>`]] : null,
      ['Integrated (RK4) for ' + f(T) + ' s', [`u₂ = ${f(a.u2 || 0)} °/s ⇒ final φ = ${deg(end[3])}`, `x = <b>${f(end[0])} m</b>, y = <b>${f(end[1])} m</b>, θ = <b>${deg(wrap(end[2]))}</b>`]]].filter(Boolean)};
};

// ---------- wheel control (Siegwart): body velocity → each wheel's steering angle and speed ----------
// V_w = V_B + Ω × r_BW ;  β = atan2(V_wy, V_wx) ;  φ̇ = |V_w| / r
K.wheelCtrl = a => {
  need(a, ['vx', 'vy', 'w']); const wheels = a.wheels && a.wheels.length ? a.wheels : [[0.2, 0.2], [0.2, -0.2], [-0.2, 0.2], [-0.2, -0.2]];
  const r = a.r || null, lines = [], rows = [];
  wheels.forEach(([px, py], i) => {
    const vx = a.vx - a.w * py, vy = a.vy + a.w * px, sp = Math.hypot(vx, vy), b = Math.atan2(vy, vx);
    rows.push({px, py, vx, vy, sp, b: b * R2D, wd: r ? sp / r : null});
    lines.push(`Wheel ${i + 1} at (${f(px)}, ${f(py)}): V_w = (${f(a.vx)} − ${f(a.w)}·${f(py)}, ${f(a.vy)} + ${f(a.w)}·${f(px)}) = (${f(vx)}, ${f(vy)}) ⇒ β = <b>${deg(b)}</b>, |V_w| = <b>${f(sp)} m/s</b>${r ? `, φ̇ = ${f(sp / r)} rad/s` : ''}`);
  });
  const icr = Math.abs(a.w) < 1e-12 ? null : [-a.vy / a.w, a.vx / a.w];
  const ans = {n: wheels.length, icrx: icr ? icr[0] : Infinity, icry: icr ? icr[1] : Infinity};
  rows.forEach((q, i) => { ans['b' + (i + 1)] = q.b; ans['s' + (i + 1)] = q.sp; });
  return {ans, rows, icr,
    steps: [['Rigid-body velocity of each wheel contact', ['V_w = V_B + Ω × r_BW = (v_x − ω y_w,  v_y + ω x_w)']], ['Steering angles and speeds', lines],
      ['ICR (robot frame)', [icr ? `ICR = (−v_y/ω, v_x/ω) = (<b>${f(icr[0])}</b>, <b>${f(icr[1])}</b>) m — every wheel axis passes through it` : 'ω = 0 ⇒ pure translation, ICR at infinity: all wheels point the same way']]]};
};

// ---------- degree of mobility, steerability, maneuverability (Siegwart) ----------
// standard wheel at polar position (α, l) with angle β: sliding constraint row C1 = [cos(α+β), sin(α+β), l sin β]
// δm = dim N[C1(βs)] = 3 − rank C1,  δs = rank C1s,  δM = δm + δs ; swedish, castor and spherical wheels add no constraint.
const rank = (Mx, tol = 1e-6) => {
  const A = Mx.map(r => r.slice()); let rk = 0; const cols = A.length ? A[0].length : 0;
  for (let c = 0; c < cols && rk < A.length; c++){
    let p = rk; for (let i = rk + 1; i < A.length; i++) if (Math.abs(A[i][c]) > Math.abs(A[p][c])) p = i;
    if (Math.abs(A[p][c]) < tol) continue;
    [A[rk], A[p]] = [A[p], A[rk]];
    for (let i = 0; i < A.length; i++) if (i !== rk){ const k = A[i][c] / A[rk][c]; for (let j = c; j < cols; j++) A[i][j] -= k * A[rk][j]; }
    rk++;
  }
  return rk;
};
K.rank = rank;
// β for a standard wheel at polar (α, l) whose plane points along ψ (robot frame): β = ψ + 90° − α
const betaFor = (alpha, l, psi) => psi + 90 - alpha;
// β that makes a wheel at polar (α, l) roll around a given ICR (robot frame)
const betaICR = (alpha, l, icr) => { const px = l * Math.cos(alpha * D2R), py = l * Math.sin(alpha * D2R); const psi = Math.atan2(px - icr[0], -(py - icr[1])) * R2D; return betaFor(alpha, l, psi); };
K.betaFor = betaFor; K.betaICR = betaICR;
const polar = (x, y) => [Math.atan2(y, x) * R2D, Math.hypot(x, y)];
const carW = (() => { const icr = [-0.26, 1.0], W = [];
  [[-0.26, 0.15, 'fixed'], [-0.26, -0.15, 'fixed'], [0.26, 0.15, 'steered'], [0.26, -0.15, 'steered']].forEach(([x, y, t]) => { const [al, l] = polar(x, y); W.push([t, +al.toFixed(6), +betaICR(al, l, icr).toFixed(6), +l.toFixed(6), t === 'steered' ? 'A' : '']); });
  return W; })();
K.ROBOTS = {
  diff: {name: 'Differential drive (2 fixed + castor)', wheels: [['fixed', 90, 0, 0.25], ['fixed', -90, 180, 0.25], ['castor', 180, 0, 0.3]]},
  tri: {name: 'Tricycle (2 fixed rear + 1 steered front)', wheels: [['fixed', 90, 0, 0.25], ['fixed', -90, 180, 0.25], ['steered', 0, 90, 0.5]]},
  car: {name: 'Car / Ackermann (front pair coupled)', wheels: carW},
  bike: {name: 'Bicycle (1 fixed + 1 steered)', wheels: [['fixed', 180, -90, 0.5], ['steered', 0, 90, 0.5]]},
  twosteer: {name: 'Two-steer: 2 steered wheels + castor', wheels: [['steered', 0, 90, 0.4], ['steered', 180, 90, 0.4], ['castor', 90, 0, 0.3]]},
  omnisteer: {name: 'Omni-steer: 1 steered + 2 Swedish', wheels: [['steered', 0, 90, 0.4], ['swedish', 120, 0, 0.4], ['swedish', 240, 0, 0.4]]},
  synchro: {name: 'Synchro drive (all wheels steered together)', wheels: [0, 120, 240].map(al => ['steered', al, betaFor(al, 0.3, 0), 0.3, 'S'])},
  omni3: {name: 'Omnidirectional (3 Swedish wheels)', wheels: [['swedish', 0, 0, 0.3], ['swedish', 120, 0, 0.3], ['swedish', 240, 0, 0.3]]},
  omni4: {name: 'Mecanum (4 Swedish wheels)', wheels: [['swedish', 45, 0, 0.3], ['swedish', 135, 0, 0.3], ['swedish', 225, 0, 0.3], ['swedish', 315, 0, 0.3]]},
  ball: {name: 'Spherical-wheel robot', wheels: [['spherical', 0, 0, 0.2], ['spherical', 120, 0, 0.2], ['spherical', 240, 0, 0.2]]},
  cart: {name: 'Fixed wheels on two axles (rotate only)', wheels: [['fixed', 90, 0, 0.25], ['fixed', 0, 0, 0.4]]},
  stuck: {name: 'Fixed wheels, no common ICR (stuck)', wheels: [['fixed', 90, 0, 0.25], ['fixed', 0, 0, 0.4], ['fixed', -90, 90, 0.3]]}
};
K.mobility = a => {
  const W = (a.wheels || []).map(w => Array.isArray(w) ? {type: String(w[0]), alpha: +w[1], beta: +w[2], l: +w[3], group: String(w[4] || '').replace(/[^\w]/g, '')} : w);
  if (!W.length) throw new Error('Add at least one wheel');
  const row = w => { const al = w.alpha * D2R, be = w.beta * D2R; return [Math.cos(al + be), Math.sin(al + be), w.l * Math.sin(be)]; };
  const fixed = W.filter(w => w.type === 'fixed'), steer = W.filter(w => w.type === 'steered');
  const C1f = fixed.map(row), C1sAll = steer.map(row);
  // wheels that are steered together (an Ackermann linkage, a synchro belt) give one steering input
  const groups = new Map(); steer.forEach((w, i) => { const g = w.group || 'w' + i; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); });
  const C1 = C1f.concat(C1sAll), rC1 = rank(C1), rf = rank(C1f);
  const dm = 3 - rC1;
  // steerability: independent steering inputs that change the constraint (a coupled group counts once)
  const rs = Math.min(rank(C1sAll), groups.size);
  const ds = rs;
  const dM = dm + ds;
  const free = W.filter(w => w.type !== 'fixed' && w.type !== 'steered').length;
  const kind = dm === 0 ? 'cannot move (all motion is blocked)' : dM === 3 && dm === 3 ? 'omnidirectional (holonomic)' : dM === 3 ? 'can reach any pose, but must steer first (non-holonomic)' : dM === 2 ? (dm === 2 ? 'differential-drive type (non-holonomic)' : 'tricycle / car type (non-holonomic)') : 'only one path (rail-like)';
  const holo = dm === 3;
  const lines = W.map((w, i) => `Wheel ${i + 1}: ${w.type}${w.group ? ' [' + w.group + ']' : ''}, α = ${f(w.alpha)}°, β = ${f(w.beta)}°, l = ${f(w.l)} m${w.type === 'fixed' || w.type === 'steered' ? ` ⇒ C₁ row [${row(w).map(x => f(x, 3)).join(', ')}]` : ' ⇒ no sliding constraint'}`);
  return {ans: {nf: fixed.length, ns: steer.length, nfree: free, rf, rC1, dm, ds, dM, holo, kind, dof: 3, ddof: dm},
    steps: [['Wheels and sliding constraints', ['Sliding constraint of a fixed or steered standard wheel: [cos(α+β)  sin(α+β)  l sin β] · R(θ) ξ̇ = 0', ...lines]],
      ['Degree of mobility', [`rank C₁(β_s) = rank [C₁f; C₁s] = <b>${rC1}</b>${fixed.length ? ` (fixed wheels alone: rank ${rf})` : ''}`, `δ_m = 3 − rank C₁ = <b>${dm}</b>`]],
      ['Degree of steerability', [`δ_s = rank C₁s = <b>${ds}</b>${groups.size < steer.length ? ` (${steer.length} steered wheels in ${groups.size} coupled group${groups.size > 1 ? 's' : ''})` : ''}`]],
      ['Maneuverability', [`δ_M = δ_m + δ_s = ${dm} + ${ds} = <b>${dM}</b>`, `Robot type (δ_M, δ_s) = (${dM}, ${ds}): <b>${kind}</b>`,
        `DOF in the plane = 3; differentiable DOF (DDOF) = δ_m = ${dm} ⇒ ${holo ? '<b>holonomic</b> (DDOF = DOF)' : '<b>non-holonomic</b> (DDOF < DOF)'}`,
        'Limits: 0 ≤ δ_s ≤ 2, 1 ≤ δ_m ≤ 3, 2 ≤ δ_M ≤ 3 for a robot that can move in the plane.']]]};
};

// ---------- synchronous and omnidirectional drives ----------
K.omni3 = a => {
  // three Swedish 90° wheels at 120°, distance L from the centre; inverse kinematics in the robot frame
  need(a, ['vx', 'vy', 'w', 'L']); const ang = [0, 120, 240].map(x => (x + (a.off || 0)) * D2R), r = a.r || null;
  const sp = ang.map(t => -Math.sin(t) * a.vx + Math.cos(t) * a.vy + a.L * a.w);
  const ans = {}; sp.forEach((s, i) => { ans['v' + (i + 1)] = s; if (r) ans['p' + (i + 1)] = s / r; });
  return {ans, steps: [['Inverse kinematics (wheel i at angle γᵢ, rolling direction tangent)', ['vᵢ = −sin γᵢ · v_x + cos γᵢ · v_y + L · ω'].concat(sp.map((s, i) => `Wheel ${i + 1} (γ = ${f(ang[i] * R2D)}°): v = <b>${f(s)} m/s</b>${r ? ` ⇒ φ̇ = ${f(s / r)} rad/s` : ''}`))],
    ['Why omnidirectional', ['Swedish wheels roll freely sideways, so they add no sliding constraint: δ_m = 3. The robot can translate in any direction while rotating.']]],
    path: trace(Math.hypot(a.vx, a.vy), a.w, a.T || 5, 0, 0, Math.atan2(a.vy, a.vx))};
};
K.synchro = a => {
  need(a, ['v', 'w', 'T']); const path = []; let x = 0, y = 0, phi = (a.phi0 || 0) * D2R; const n = 200, h = a.T / n;
  path.push([x, y, phi]);
  for (let i = 0; i < n; i++){ x += a.v * Math.cos(phi) * h; y += a.v * Math.sin(phi) * h; phi += a.w * D2R * h; path.push([x, y, phi]); }
  return {ans: {x, y, phi: wrap(phi) * R2D}, path, steps: [['Synchro drive', ['All wheels are driven by one motor and steered by another: v (drive) and ω (steer) are independent. The chassis does not rotate; only the wheel direction φ changes.', 'ẋ = v cos φ,  ẏ = v sin φ,  φ̇ = ω'], ], ['After ' + f(a.T) + ' s', [`x = <b>${f(x)} m</b>, y = <b>${f(y)} m</b>, wheel heading φ = <b>${deg(wrap(phi))}</b>`]]]};
};

K.f = f; K.arc = arc; K.trace = trace;
root.robocalc = K;
if (typeof module !== 'undefined') module.exports = K;
})(typeof window !== 'undefined' ? (window.EC = window.EC || {}) : this);
