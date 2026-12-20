/* Mobile Robots app: wheeled-robot kinematics from the course files (Siegwart's kinematics chapter and the
   wheeled-robot lecture). Pick a topic, change the inputs, read the worked solution, and watch the robot drive
   the computed path. The maths lives in EC.robocalc (js/robocalc.js). */
(function(){
'use strict';
const {$, $$} = EC;
const K = EC.robocalc, f = K.f;
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const R2D = 180 / Math.PI, D2R = Math.PI / 180;

// field: [key, label, unit, type] — n number (default), p rows "a,b; c,d", w wheel rows, s:a|b select
const ITEMS = [
 {id: 'diffFwd', name: 'Differential drive: wheel speeds → motion', fn: 'diffFwd', draw: 'path', robot: 'diff',
  fields: [['VL', 'Left wheel speed V_L', 'm/s'], ['VR', 'Right wheel speed V_R', 'm/s'], ['L', 'Distance between the wheels L', 'm'], ['T', 'Drive time', 's'], ['th0', 'Start heading θ₀', '°']],
  sum: [['v', 'Forward speed v', 'm/s'], ['w', 'Turn rate ω', 'rad/s'], ['R', 'Radius to ICR R', 'm'], ['kind', 'Motion', ''], ['x', 'Final x', 'm'], ['y', 'Final y', 'm'], ['th', 'Final θ', '°']],
  ex: [['Curve left: V_L 0.4, V_R 0.6, L 0.5', {VL: 0.4, VR: 0.6, L: 0.5, T: 8}], ['Straight line: V_R = V_L', {VL: 0.5, VR: 0.5, L: 0.5, T: 4}], ['Spin in place: V_R = −V_L', {VL: -0.3, VR: 0.3, L: 0.5, T: 4}],
    ['Pivot on the left wheel: V_L = 0', {VL: 0, VR: 0.4, L: 0.5, T: 6}], ['Curve right: V_L 0.8, V_R 0.5', {VL: 0.8, VR: 0.5, L: 0.4, T: 6}]]},
 {id: 'diffInv', name: 'Differential drive: wanted motion → wheel speeds', fn: 'diffInv', draw: 'path', robot: 'diff',
  fields: [['v', 'Wanted forward speed v', 'm/s'], ['w', 'Wanted turn rate ω', 'rad/s'], ['L', 'Wheel separation L', 'm'], ['r', 'Wheel radius r (optional)', 'm'], ['T', 'Drive time', 's']],
  sum: [['VR', 'Right wheel V_R', 'm/s'], ['VL', 'Left wheel V_L', 'm/s'], ['R', 'Turning radius', 'm'], ['wR', 'φ̇ right', 'rad/s'], ['wL', 'φ̇ left', 'rad/s'], ['rpmR', 'Right', 'rpm'], ['rpmL', 'Left', 'rpm']],
  ex: [['0.5 m/s, 0.4 rad/s, L 0.5, r 5 cm', {v: 0.5, w: 0.4, L: 0.5, r: 0.05, T: 8}], ['Circle of 1 m radius at 0.3 m/s', {v: 0.3, w: 0.3, L: 0.35, r: 0.04, T: 21}]]},
 {id: 'odometry', name: 'Wheel odometry (encoder steps → pose)', fn: 'odometry', draw: 'path', robot: 'diff',
  fields: [['moves', 'Wheel travel per step  Δs_L, Δs_R; …  (or ticks)', 'm', 'p'], ['b', 'Wheel base b', 'm'], ['ticks', 'Encoder ticks per turn (if the steps are ticks)', ''], ['r', 'Wheel radius r (for ticks)', 'm'], ['x0', 'Start x', 'm'], ['y0', 'Start y', 'm'], ['th0', 'Start θ', '°']],
  sum: [['x', 'x', 'm'], ['y', 'y', 'm'], ['th', 'θ', '°'], ['n', 'Steps', ''], ['dist', 'Distance driven', 'm']],
  ex: [['Square-ish: straight, quarter turn, straight…', {moves: [[1, 1], [0, 0.785398], [1, 1], [0, 0.785398], [1, 1]], b: 0.5}], ['One arc: Δs_L = π/4, Δs_R = π/2, b 0.5', {moves: [[0.785398, 1.570796]], b: 0.5}],
    ['Encoder: 360 ticks/turn, r 5 cm', {moves: [[1000, 1000], [500, 800], [1000, 1000]], b: 0.3, ticks: 360, r: 0.05}]]},
 {id: 'tricycle', name: 'Tricycle (steered front wheel)', fn: 'tricycle', draw: 'path', robot: 'tri',
  fields: [['v', 'Front wheel speed v', 'm/s'], ['alpha', 'Steering angle α', '°'], ['d', 'Front wheel to rear axle d', 'm'], ['T', 'Drive time', 's']],
  sum: [['vx', 'Body speed v cos α', 'm/s'], ['w', 'θ̇', 'rad/s'], ['R', 'ICR from rear axle', 'm'], ['Rf', 'ICR from front wheel', 'm'], ['x', 'x', 'm'], ['y', 'y', 'm'], ['th', 'θ', '°']],
  ex: [['v 1 m/s, α 30°, d 1 m', {v: 1, alpha: 30, d: 1, T: 8}], ['Gentle: α 10°, d 1.2', {v: 0.8, alpha: 10, d: 1.2, T: 10}], ['Right turn: α −25°', {v: 1, alpha: -25, d: 1, T: 6}]]},
 {id: 'ackermann', name: 'Ackermann steering angles', fn: 'ackermann', draw: 'ack',
  fields: [['d', 'Track width d (kingpin to kingpin)', 'm'], ['l', 'Wheelbase l', 'm'], ['R', 'Turning radius R (to the centre line)', 'm'], ['ti', 'or inner wheel angle θ_i', '°'], ['to', 'or outer wheel angle θ_o', '°']],
  sum: [['ti', 'Inner wheel θ_i', '°'], ['to', 'Outer wheel θ_o', '°'], ['tc', 'Bicycle angle', '°'], ['diff', 'θ_i − θ_o', '°'], ['chk', 'cot θ_o − cot θ_i', ''], ['dl', 'd / l', ''], ['R', 'R', 'm'], ['Rmax', 'Outer swept radius', 'm']],
  ex: [['Car: d 1.5, l 2.5, R 6 m', {d: 1.5, l: 2.5, R: 6}], ['From the inner angle 35°', {d: 1.5, l: 2.7, ti: 35}], ['Small robot: d 0.3, l 0.4, R 1', {d: 0.3, l: 0.4, R: 1}]]},
 {id: 'carlike', name: 'Car-like model (u₁, φ, u₂)', fn: 'carlike', draw: 'path', robot: 'car',
  fields: [['u1', 'Drive speed u₁', 'm/s'], ['phi', 'Steering angle φ', '°'], ['u2', 'Steering rate u₂', '°/s'], ['l', 'Wheelbase l', 'm'], ['phiMax', 'Max steering φ_max', '°'], ['T', 'Drive time', 's']],
  sum: [['w', 'θ̇ at start', 'rad/s'], ['R', 'Turning radius', 'm'], ['Rmin', 'Minimum radius', 'm'], ['x', 'x', 'm'], ['y', 'y', 'm'], ['th', 'θ', '°'], ['phiEnd', 'Final φ', '°']],
  ex: [['u₁ 1, φ 20°, l 2.5, φ_max 35°', {u1: 1, phi: 20, l: 2.5, phiMax: 35, T: 12}], ['Lane change: φ 15° → −15° (u₂ −6 °/s)', {u1: 2, phi: 15, u2: -6, l: 2.5, phiMax: 30, T: 5}], ['Spiral: steering keeps increasing', {u1: 1, phi: 0, u2: 4, l: 2, phiMax: 40, T: 15}]]},
 {id: 'wheelCtrl', name: 'Wheel control: steering angle of each wheel', fn: 'wheelCtrl', draw: 'wheels',
  fields: [['vx', 'Body velocity v_x (robot frame)', 'm/s'], ['vy', 'Body velocity v_y', 'm/s'], ['w', 'Rotation ω', 'rad/s'], ['wheels', 'Wheel positions x, y; …', 'm', 'p'], ['r', 'Wheel radius r (optional)', 'm']],
  sum: [['b1', 'β wheel 1', '°'], ['s1', '|V| wheel 1', 'm/s'], ['b2', 'β wheel 2', '°'], ['s2', '|V| wheel 2', 'm/s'], ['b3', 'β wheel 3', '°'], ['s3', '|V| wheel 3', 'm/s'], ['b4', 'β wheel 4', '°'], ['s4', '|V| wheel 4', 'm/s'], ['icrx', 'ICR x', 'm'], ['icry', 'ICR y', 'm']],
  ex: [['4-wheel steer: v_x 1, ω 0.5', {vx: 1, vy: 0, w: 0.5, wheels: [[0.2, 0.2], [0.2, -0.2], [-0.2, 0.2], [-0.2, -0.2]], r: 0.05}], ['Crab sideways: v_x = v_y', {vx: 0.5, vy: 0.5, w: 0, wheels: [[0.2, 0.2], [0.2, -0.2], [-0.2, 0.2], [-0.2, -0.2]]}],
    ['Spin about the centre', {vx: 0, vy: 0, w: 1, wheels: [[0.2, 0.2], [0.2, -0.2], [-0.2, 0.2], [-0.2, -0.2]]}], ['3 wheels, rotate about a point', {vx: 0.3, vy: 0.1, w: 0.6, wheels: [[0.3, 0], [-0.15, 0.26], [-0.15, -0.26]]}]]},
 {id: 'mobility', name: 'Mobility, steerability, maneuverability', fn: 'mobility', draw: 'mob',
  fields: [['preset', 'Robot', '', 's:' + Object.keys(K.ROBOTS).join('|')], ['wheels', 'Wheels: type, α°, β°, l, group; …  (fixed / steered / castor / swedish / spherical)', '', 'w']],
  build: v => ({wheels: v.wheels}),
  sum: [['dm', 'Degree of mobility δ_m', ''], ['ds', 'Degree of steerability δ_s', ''], ['dM', 'Maneuverability δ_M', ''], ['rC1', 'rank C₁', ''], ['holo', 'Holonomic', ''], ['ddof', 'DDOF', ''], ['kind', 'Type', '']],
  ex: Object.entries(K.ROBOTS).map(([k, r]) => [r.name, {preset: k, wheels: r.wheels}])},
 {id: 'omni3', name: 'Omnidirectional (3 Swedish wheels)', fn: 'omni3', draw: 'path', robot: 'omni',
  fields: [['vx', 'v_x (robot frame)', 'm/s'], ['vy', 'v_y', 'm/s'], ['w', 'ω', 'rad/s'], ['L', 'Wheel distance from the centre L', 'm'], ['r', 'Wheel radius r (optional)', 'm'], ['T', 'Drive time', 's']],
  sum: [['v1', 'Wheel 1', 'm/s'], ['v2', 'Wheel 2', 'm/s'], ['v3', 'Wheel 3', 'm/s'], ['p1', 'φ̇₁', 'rad/s'], ['p2', 'φ̇₂', 'rad/s'], ['p3', 'φ̇₃', 'rad/s']],
  ex: [['Forward 1 m/s', {vx: 1, vy: 0, w: 0, L: 0.2, r: 0.04, T: 4}], ['Sideways 0.5 m/s', {vx: 0, vy: 0.5, w: 0, L: 0.2, T: 4}], ['Drive while spinning', {vx: 0.5, vy: 0, w: 1, L: 0.2, T: 6}]]},
 {id: 'synchro', name: 'Synchro drive', fn: 'synchro', draw: 'path', robot: 'omni',
  fields: [['v', 'Drive speed v', 'm/s'], ['w', 'Steering rate ω', '°/s'], ['phi0', 'Start wheel heading', '°'], ['T', 'Drive time', 's']],
  sum: [['x', 'x', 'm'], ['y', 'y', 'm'], ['phi', 'Wheel heading', '°']],
  ex: [['v 1, ω 10 °/s for 9 s', {v: 1, w: 10, T: 9}], ['Straight at 45°', {v: 0.5, w: 0, phi0: 45, T: 6}]]}
];

let cur = EC.store.get('robo', {item: 'diffFwd', vals: {}});
const root = $('#v-robo');
root.innerHTML = `<div class="mwrap"><div class="mside scroll"><div class="mitems" id="ritems"></div><div id="rform" class="mform"></div></div>
<div class="mout scroll paper"><div id="rsum" class="msum"></div><div id="rdraw" class="rdraw"></div><div class="eout" id="rres"></div></div></div>`;
const item = () => ITEMS.find(i => i.id === cur.item) || ITEMS[0];

const num = x => { let v; try { v = Number(window.math ? math.evaluate(String(x).replace(/−/g, '-').replace(/×/g, '*')) : x); } catch (e) { v = NaN; } if (!isFinite(v)) throw new Error(`“${x}” is not a number`); return v; };
function parse(type, s){
  s = String(s ?? '').trim();
  if (type && type.startsWith('s:')) return s;
  if (s === '') return undefined;
  if (type === 'p') return s.split(/[;\n]+/).map(r => r.trim()).filter(Boolean).map(r => r.split(/[,\s]+/).filter(Boolean).map(num));
  if (type === 'w') return s.split(/[;\n]+/).map(r => r.trim()).filter(Boolean).map(r => { const q = r.split(/[,\s]+/).filter(Boolean);
    const t = (q[0] || '').toLowerCase(); if (!/^(fixed|steered|castor|swedish|spherical)$/.test(t)) throw new Error(`Wheel type “${q[0]}”: use fixed, steered, castor, swedish or spherical`);
    return [t, num(q[1] ?? 0), num(q[2] ?? 0), num(q[3] ?? 0.3), /^\w{1,8}$/.test(q[4] || '') ? q[4] : '']; });
  return num(s);
}
const show = (type, v) => v == null ? '' : type === 'p' ? v.map(r => r.join(', ')).join('; ') : type === 'w' ? v.map(r => r.filter((x, i) => i < 4 || x).map(x => typeof x === 'number' ? +x.toFixed(3) : x).join(', ')).join(';\n') : String(v);

function renderForm(){
  const it = item();
  $('#ritems').innerHTML = ITEMS.map(i => `<button class="btn sm" aria-pressed="${i.id === it.id}" data-i="${i.id}">${i.name}</button>`).join('');
  const vals = cur.vals[it.id] || it.ex[0][1];
  $('#rform').innerHTML = `<label class="field wide">Example from the lectures<select class="inp" id="rex"><option value="">— load an example —</option>${it.ex.map((e, k) => `<option value="${k}">${esc(e[0])}</option>`).join('')}</select></label>` +
    it.fields.map(([k, l, u, ty]) => {
      if (ty && ty.startsWith('s:')) return `<label class="field wide">${l}<select class="inp" data-k="${k}" data-ty="${ty}">${ty.slice(2).split('|').map(o => `<option ${String(vals[k] ?? '') === o ? 'selected' : ''} value="${o}">${esc(K.ROBOTS[o] ? K.ROBOTS[o].name : o)}</option>`).join('')}</select></label>`;
      const big = ty === 'p' || ty === 'w';
      return `<label class="field${big ? ' wide' : ''}"><span>${l}${u ? ` <span class="u">[${u}]</span>` : ''}</span>${big ? `<textarea class="inp" rows="${ty === 'w' ? 5 : 2}" data-k="${k}" data-ty="${ty}">${esc(show(ty, vals[k]))}</textarea>` : `<input class="inp" inputmode="decimal" data-k="${k}" data-ty="${ty || 'n'}" value="${esc(show(ty, vals[k]))}" autocomplete="off">`}</label>`;
    }).join('') + `<p class="hint wide">Units: m, s, m/s, rad/s; angles in degrees. Fields accept expressions such as <span class="mono">pi/4</span>. Answers and the drawing update as you type.</p>`;
  solve();
}
function read(){
  const it = item(), v = {};
  $$('#rform [data-k]').forEach(el => { const x = parse(el.dataset.ty, el.value); if (x !== undefined && x !== '') v[el.dataset.k] = x; });
  return v;
}
const fmt = x => typeof x === 'boolean' ? (x ? 'yes' : 'no') : typeof x === 'number' ? f(x, 4) : esc(x);
let last = null;
function solve(){
  const it = item();
  try {
    const v = read(); cur.vals[it.id] = v; EC.store.set('robo', cur);
    const r = K[it.fn](it.build ? it.build(v) : v); last = {it, v, r};
    $('#rsum').innerHTML = `<div class="ans">${it.sum.filter(([k]) => r.ans[k] != null && !(typeof r.ans[k] === 'number' && Number.isNaN(r.ans[k]))).map(([k, l, u]) => `<div><span>${l}</span><b>${fmt(r.ans[k])}</b>${u ? ` <i>${u}</i>` : ''}</div>`).join('')}</div>`;
    $('#rres').innerHTML = r.steps.map(([t, ls]) => `<div class="st"><h4>${t}</h4>${ls.filter(Boolean).map(l => `<div class="eq">${l}</div>`).join('')}</div>`).join('');
    $('#rdraw').innerHTML = draw(it, v, r);
    play(false);
  } catch (e) {
    last = null; $('#rsum').innerHTML = `<p class="err">${esc(e.message || e)}</p>`; $('#rres').innerHTML = ''; $('#rdraw').innerHTML = '';
  }
}

// ---------- drawings ----------
const W = 420, H = 300;
function fit(pts, pad = 34){
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  pts.forEach(([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
  if (!isFinite(x0)){ x0 = -1; x1 = 1; y0 = -1; y1 = 1; }
  const span = Math.max(x1 - x0, y1 - y0, 0.5), s = Math.min((W - 2 * pad) / Math.max(x1 - x0, span * 0.35), (H - 2 * pad) / Math.max(y1 - y0, span * 0.35));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return {s, X: x => W / 2 + (x - cx) * s, Y: y => H / 2 - (y - cy) * s};
}
// top view of a robot at the origin facing +x, drawn in pixels (size sz)
function body(kind, sz, steer = 0){
  const wh = (x, y, a, w = sz * 0.36, h = sz * 0.13) => `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${h / 3}" transform="translate(${x} ${y}) rotate(${-a})" class="rwh"/>`;
  if (kind === 'tri' || kind === 'car'){
    const L = sz * 0.9, T = sz * 0.6;
    return `<rect x="${-L * 0.15}" y="${-T / 2}" width="${L * 1.05}" height="${T}" rx="${sz * 0.12}" class="rbody"/>` + wh(0, -T / 2, 0) + wh(0, T / 2, 0) +
      (kind === 'tri' ? wh(L * 0.75, 0, steer) : wh(L * 0.75, -T / 2, steer) + wh(L * 0.75, T / 2, steer)) + `<path d="M${L * 0.55} 0h${L * 0.3}" class="rdir"/>`;
  }
  if (kind === 'omni') return `<circle r="${sz * 0.42}" class="rbody"/>` + [0, 120, 240].map(a => { const t = a * D2R; return wh(Math.cos(t) * sz * 0.42, -Math.sin(t) * sz * 0.42, a + 90, sz * 0.26, sz * 0.12); }).join('') + `<path d="M0 0h${sz * 0.42}" class="rdir"/>`;
  return `<circle r="${sz * 0.42}" class="rbody"/>` + wh(0, -sz * 0.42, 0) + wh(0, sz * 0.42, 0) + `<circle cx="${-sz * 0.3}" r="${sz * 0.06}" class="rwh"/><path d="M0 0h${sz * 0.4}" class="rdir"/>`;
}
const grid = () => `<rect width="${W}" height="${H}" class="rbg"/>`;
function draw(it, v, r){
  if (it.draw === 'path' && r.path){
    const pts = r.path.map(p => [p[0], p[1]]); if (r.icr) pts.push(r.icr);
    const T = fit(pts), d = r.path.map((p, i) => `${i ? 'L' : 'M'}${T.X(p[0]).toFixed(1)} ${T.Y(p[1]).toFixed(1)}`).join('');
    const sz = 30, steer = it.robot === 'tri' ? (v.alpha || 0) : it.robot === 'car' ? (v.phi || 0) : 0;
    const icr = r.icr ? `<circle cx="${T.X(r.icr[0])}" cy="${T.Y(r.icr[1])}" r="4" class="ricr"/><text x="${T.X(r.icr[0]) + 6}" y="${T.Y(r.icr[1]) - 6}">ICR</text>` : '';
    const sc = 1 / T.s, bar = Math.pow(10, Math.floor(Math.log10(sc * 120))), px = bar * T.s;
    return `<div class="row rtool"><button class="btn sm" id="rplay">▶ Drive</button><span class="hint">Path for the inputs above${r.icr ? ' — the dot is the instantaneous centre of rotation' : ''}.</span></div>
<svg class="mfig rfig" viewBox="0 0 ${W} ${H}" role="img" aria-label="Robot path">${grid()}<path d="M${T.X(0)} 14V${H - 14}M14 ${T.Y(0)}H${W - 14}" class="rax"/>${icr}
<path d="${d}" class="rpath"/><circle cx="${T.X(r.path[0][0])}" cy="${T.Y(r.path[0][1])}" r="3.5" class="rstart"/>
<g id="rbot" data-sz="${sz}" transform="translate(${T.X(r.path.at(-1)[0])} ${T.Y(r.path.at(-1)[1])}) rotate(${-r.path.at(-1)[2] * R2D})">${body(it.robot, sz, steer)}</g>
<path d="M14 ${H - 12}h${px}" class="rscale"/><text x="14" y="${H - 16}">${f(bar)} m</text></svg>`;
  }
  if (it.draw === 'ack'){
    const {d, l, R} = r.ans ? {d: v.d, l: v.l, R: r.ans.R} : {};
    const ext = [[0, -d / 2 - 0.3], [l + 0.4, d / 2 + 0.3], [0, R], [l, R]];
    const T = fit(ext.concat([[ -0.3, 0]]), 26), ti = r.ans.ti, to = r.ans.to;
    const icr = [0, R];
    const wheel = (x, y, a) => `<rect x="-12" y="-4" width="24" height="8" rx="2" class="rwh" transform="translate(${T.X(x)} ${T.Y(y)}) rotate(${-a})"/>`;
    const ray = (x, y) => `<path d="M${T.X(x)} ${T.Y(y)}L${T.X(icr[0])} ${T.Y(icr[1])}" class="rray"/>`;
    return `<svg class="mfig rfig" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ackermann geometry">${grid()}
<rect x="${T.X(-0.25)}" y="${T.Y(d / 2 + 0.15)}" width="${(l + 0.5) * T.s}" height="${(d + 0.3) * T.s}" rx="8" class="rbody"/>
${ray(0, d / 2)}${ray(0, -d / 2)}${ray(l, d / 2)}${ray(l, -d / 2)}<path d="M${T.X(-0.3)} ${T.Y(0)}H${T.X(icr[0])}M${T.X(0)} ${T.Y(-d / 2)}V${T.Y(R)}" class="rax"/>
${wheel(0, d / 2, 0)}${wheel(0, -d / 2, 0)}${wheel(l, d / 2, ti)}${wheel(l, -d / 2, to)}
<circle cx="${T.X(icr[0])}" cy="${T.Y(icr[1])}" r="4" class="ricr"/><text x="${T.X(icr[0]) + 6}" y="${T.Y(icr[1]) + 4}">ICR</text>
<text x="${T.X(l) + 14}" y="${T.Y(d / 2) - 8}">θi ${f(ti, 3)}°</text><text x="${T.X(l) + 14}" y="${T.Y(-d / 2) + 16}">θo ${f(to, 3)}°</text></svg>`;
  }
  if (it.draw === 'wheels' && r.rows){
    const pts = r.rows.map(q => [q.px, q.py]).concat([[0, 0]]); if (r.icr && Math.hypot(...r.icr) < 4) pts.push(r.icr);
    const T = fit(pts, 46), sp = Math.max(...r.rows.map(q => q.sp), 1e-9);
    return `<svg class="mfig rfig" viewBox="0 0 ${W} ${H}" role="img" aria-label="Wheel steering angles">${grid()}<defs><marker id="rar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" class="rarr"/></marker></defs>
<path d="M${T.X(0)} 10V${H - 10}M10 ${T.Y(0)}H${W - 10}" class="rax"/>
${r.rows.map((q, i) => { const x = T.X(q.px), y = T.Y(q.py), a = q.b, L = 34 * q.sp / sp; return `<rect x="-12" y="-4" width="24" height="8" rx="2" class="rwh" transform="translate(${x} ${y}) rotate(${-a})"/><path d="M${x} ${y}l${(L * Math.cos(a * D2R)).toFixed(1)} ${(-L * Math.sin(a * D2R)).toFixed(1)}" class="rvec" marker-end="url(#rar)"/><text x="${x + 8}" y="${y + 18}">${i + 1}: ${f(a, 3)}°</text>` + (r.icr && Math.hypot(...r.icr) < 4 ? `<path d="M${x} ${y}L${T.X(r.icr[0])} ${T.Y(r.icr[1])}" class="rray"/>` : ''); }).join('')}
${r.icr && Math.hypot(...r.icr) < 4 ? `<circle cx="${T.X(r.icr[0])}" cy="${T.Y(r.icr[1])}" r="4" class="ricr"/><text x="${T.X(r.icr[0]) + 6}" y="${T.Y(r.icr[1]) - 6}">ICR</text>` : ''}</svg>`;
  }
  if (it.draw === 'mob'){
    const Wh = (v.wheels || []).map(w => ({type: w[0], al: w[1], be: w[2], l: w[3]}));
    const T = fit(Wh.map(w => [w.l * Math.cos(w.al * D2R), w.l * Math.sin(w.al * D2R)]).concat([[0.3, 0.3], [-0.3, -0.3]]), 50);
    const icon = w => { const x = T.X(w.l * Math.cos(w.al * D2R)), y = T.Y(w.l * Math.sin(w.al * D2R)), psi = w.al + w.be - 90;
      if (w.type === 'castor' || w.type === 'spherical') return `<circle cx="${x}" cy="${y}" r="${w.type === 'spherical' ? 9 : 6}" class="rwh"/>${w.type === 'castor' ? `<path d="M${x} ${y}l-8 -8" class="rray"/>` : ''}`;
      if (w.type === 'swedish') return `<g transform="translate(${x} ${y}) rotate(${-(w.al + 90)})"><rect x="-13" y="-6" width="26" height="12" rx="3" class="rwh"/><path d="M-8 -6l4 12M-2 -6l4 12M4 -6l4 12" class="rroll"/></g>`;
      return `<g transform="translate(${x} ${y}) rotate(${-psi})"><rect x="-13" y="-4.5" width="26" height="9" rx="2" class="rwh ${w.type === 'steered' ? 'rst' : ''}"/>${w.type === 'steered' ? '<circle r="2.5" class="ricr"/>' : ''}</g>`; };
    return `<svg class="mfig rfig" viewBox="0 0 ${W} ${H}" role="img" aria-label="Wheel layout">${grid()}<circle cx="${T.X(0)}" cy="${T.Y(0)}" r="${Math.max(...Wh.map(w => w.l), 0.2) * T.s + 8}" class="rbody"/>
<path d="M${T.X(0)} ${T.Y(0)}h${0.25 * T.s}" class="rdir"/><text x="${T.X(0) + 0.25 * T.s + 4}" y="${T.Y(0) + 4}">x_R</text>${Wh.map(icon).join('')}
<text x="12" y="20">δm = ${r.ans.dm}, δs = ${r.ans.ds}, δM = ${r.ans.dM}</text><text x="12" y="38" class="rmut">fixed ▭  steered ▭•  castor ○  swedish ▭/  spherical ◯</text></svg>`;
  }
  return '';
}
// drive the robot icon along the computed path
let raf = 0;
function play(on){
  cancelAnimationFrame(raf);
  if (!on || !last || !last.r.path) return;
  const g = $('#rbot'); if (!g) return;
  const svg = g.ownerSVGElement, pts = last.r.path, T = fit(pts.map(p => [p[0], p[1]]).concat(last.r.icr ? [last.r.icr] : []));
  const dur = Math.min(6000, Math.max(1500, (last.v.T || 5) * 400)), t0 = performance.now();
  const step = now => {
    const k = Math.max(0, Math.min(1, (now - t0) / dur)), i = Math.min(pts.length - 1, Math.floor(k * (pts.length - 1))), p = pts[i];
    g.setAttribute('transform', `translate(${T.X(p[0])} ${T.Y(p[1])}) rotate(${-p[2] * R2D})`);
    if (k < 1 && svg.isConnected) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

$('#ritems').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; cur.item = b.dataset.i; renderForm(); });
$('#rdraw').addEventListener('click', e => { if (e.target.closest('#rplay')) play(true); });
$('#rform').addEventListener('input', e => { if (e.target.dataset.k === 'preset') return; solve(); });
$('#rform').addEventListener('change', e => {
  const it = item();
  if (e.target.id === 'rex'){ const k = e.target.value; if (k === '') return; cur.vals[it.id] = JSON.parse(JSON.stringify(it.ex[k][1])); renderForm(); EC.toast('Example loaded'); return; }
  if (e.target.dataset.k === 'preset'){ const p = K.ROBOTS[e.target.value]; if (p){ cur.vals[it.id] = {preset: e.target.value, wheels: p.wheels}; renderForm(); } }
});
EC.robo = {show: () => {}, ITEMS, solveWith: (id, vals) => { cur.item = id; cur.vals[id] = vals; renderForm(); return $('#rsum').textContent; }, play: () => play(true)};
renderForm();
})();
