// PLC engine: parser, scan cycle, every instruction of Table 1-1, the book's figures and problems, process control.
const P = require('../js/plccore.js');
let fail = 0, n = 0;
const eq = (name, got, exp) => { n++; if (JSON.stringify(got) !== JSON.stringify(exp)){ fail++; console.log('FAIL', name, 'got', JSON.stringify(got), 'expected', JSON.stringify(exp)); } };
const near = (name, got, exp, tol) => { n++; if (!(Math.abs(got - exp) <= tol)){ fail++; console.log('FAIL', name, 'got', got, 'expected', exp); } };
const ins = o => { const a = new Array(16).fill(0); Object.entries(o).forEach(([k, v]) => { a[+k] = v; }); return a; };
const run = (src, steps) => { const p = P.parse(src); if (p.errors.length) throw new Error(p.errors.join('; ')); const m = P.machine(); steps.forEach(([i, k = 1, dt = 0.1]) => { for (let j = 0; j < k; j++) P.scan(p, m, dt, ins(i)); }); return m; };
const tt = (src) => P.truth(P.parse(src)).rows.map(([i, o]) => i.join('') + ':' + o.join(''));
// Fig 1-20: O1 = I1·I2 + I3 ; Fig 1-23: O1 = I2·(I1 + I3)
eq('fig 1-20', tt('[XIC I1 XIC I2 , XIC I3] OTE O1'), ['000:0', '001:1', '010:0', '011:1', '100:0', '101:1', '110:1', '111:1']);
eq('fig 1-23', tt('XIC I2 [XIC I1 , XIC I3] OTE O1'), ['000:0', '001:0', '010:0', '011:1', '100:0', '101:0', '110:1', '111:1']);
eq('problem 3', tt('[XIC I0 XIC I1 , XIC I2 XIC I3] OTE O0').filter(r => r.endsWith(':1')).length, 7);
eq('XIO', tt('XIO I0 OTE O0'), ['0:1', '1:0']);
eq('nested branch', tt('[XIC I0 [XIC I1 , XIC I2] , XIO I0 XIC I3] OTE O0').length, 16);
eq('expr', P.expr(P.parse('[XIC I1 XIC I2 , XIC I3] OTE O1').rungs[0]), '(I1·I2 + I3)');
// addresses: Allen-Bradley and IEC forms
eq('AB addr', ['I:0/1', 'O:0/2', 'B3:0/4', 'B3:1/0', 'T4:3.DN', 'C5:0', 'N7:2', 'Q1', 'M5'].map(P.addr), ['I1', 'O2', 'B4', 'B16', 'T3.DN', 'C0', 'N2', 'O1', 'B5']);
eq('AB program', tt('XIC I:0/1 XIO I:0/2 OTE O:0/1'), ['00:0', '01:0', '10:1', '11:0']);
// seal-in start/stop
let m = run('[XIC I0 , XIC O0] XIO I1 OTE O0', [[{0: 1}], [{}]]); eq('seal holds', m.O[0], 1);
m = run('[XIC I0 , XIC O0] XIO I1 OTE O0', [[{0: 1}], [{}], [{1: 1}], [{}]]); eq('stop breaks seal', m.O[0], 0);
// OTL / OTU
m = run('XIC I0 OTL O0\nXIC I1 OTU O0', [[{0: 1}], [{}]]); eq('latched', m.O[0], 1);
m = run('XIC I0 OTL O0\nXIC I1 OTU O0', [[{0: 1}], [{}], [{1: 1}], [{}]]); eq('unlatched', m.O[0], 0);
// TON: done after the preset, resets when the rung goes false
m = run('XIC I0 TON T0 3\nXIC T0.DN OTE O0', [[{0: 1}, 29]]); eq('TON not yet', [m.T[0].DN, m.T[0].TT, m.O[0]], [0, 1, 0]);
m = run('XIC I0 TON T0 3\nXIC T0.DN OTE O0', [[{0: 1}, 30]]); eq('TON done', [m.T[0].DN, m.T[0].TT, m.O[0]], [1, 0, 1]);
m = run('XIC I0 TON T0 3', [[{0: 1}, 20], [{}]]); eq('TON reset', [m.T[0].ACC, m.T[0].DN], [0, 0]);
// TOF: DN on while true, off after the preset once false
m = run('XIC I0 TOF T1 2', [[{0: 1}], [{}, 19]]); eq('TOF holding', [m.T[1].DN, m.T[1].TT], [1, 1]);
m = run('XIC I0 TOF T1 2', [[{0: 1}], [{}, 21]]); eq('TOF off', [m.T[1].DN, m.T[1].TT], [0, 0]);
// RTO keeps its time; RES clears it
m = run('XIC I0 RTO T2 2\nXIC I1 RES T2', [[{0: 1}, 10], [{}, 5], [{0: 1}, 10]]); eq('RTO accumulates', m.T[2].DN, 1);
m = run('XIC I0 RTO T2 2\nXIC I1 RES T2', [[{0: 1}, 10], [{}, 5], [{1: 1}]]); eq('RTO reset', [m.T[2].ACC, m.T[2].DN], [0, 0]);
// CTU counts rising edges only; CTD; RES
m = run('XIC I0 CTU C0 3\nXIC C0.DN OTE O0', [[{0: 1}, 5], [{}], [{0: 1}], [{}], [{0: 1}]]); eq('CTU edges', [m.C[0].ACC, m.O[0]], [3, 1]);
m = run('XIC I0 CTU C0 3\nXIC I1 RES C0', [[{0: 1}], [{}], [{1: 1}]]); eq('CTU RES', m.C[0].ACC, 0);
m = run('XIC I0 CTU C0 9\nXIC I1 CTD C0 9', [[{0: 1}], [{}], [{0: 1}], [{}], [{1: 1}]]); eq('CTU/CTD', m.C[0].ACC, 1);
// ONS one-shot: true for exactly one scan
{ const p = P.parse('XIC I0 ONS B9 CTU C0 99\nXIC I0 ONS B10 ADD N0 1 N0'); const mm = P.machine(); for (let k = 0; k < 6; k++) P.scan(p, mm, 0.1, ins({0: 1})); eq('ONS once', [mm.C[0].ACC, mm.N[0]], [1, 1]); }
// compares and math
m = run('XIC I0 CTU C1 10\nGEQ C1.ACC 3 OTE O0\nEQU C1.ACC 5 OTE O1', [[{0: 1}], [{}], [{0: 1}], [{}], [{0: 1}], [{}]]); eq('GEQ 3', [m.O[0], m.O[1]], [1, 0]);
m = run('MOV 7 N0\nXIC B0 OTE B1\nGRT N0 5 OTE O0\nLES N0 5 OTE O1', [[{}]]); eq('MOV/GRT/LES', [m.N[0], m.O[0], m.O[1]], [7, 1, 0]);
m = run('XIC I0 SUB 10 4 N3', [[{0: 1}]]); eq('SUB', m.N[3], 6);
// scan order: a later rung sees bits written earlier in the same scan
m = run('XIC I0 OTE B0\nXIC B0 OTE O0', [[{0: 1}]]); eq('same scan', m.O[0], 1);
m = run('XIC B0 OTE O0\nXIC I0 OTE B0', [[{0: 1}]]); eq('next scan', m.O[0], 0);
// traffic light: 5 s green, 2 s yellow, 5 s red, repeat
{ const p = P.parse('XIO T2.DN TON T0 5\nXIC T0.DN TON T1 2\nXIC T1.DN TON T2 5\nXIO T0.DN OTE O0\nXIC T0.DN XIO T1.DN OTE O1\nXIC T1.DN OTE O2'); const mm = P.machine(); let s = '';
  for (let k = 0; k < 250; k++){ P.scan(p, mm, 0.1, ins({})); if (k % 10 === 5) s += mm.O.slice(0, 3).indexOf(1); }
  eq('traffic', s.slice(0, 24), '000001122222000001122222'); }
// errors
const e = P.parse('XIC I1 OTE\nOTE O1 XIC I2\nXIC Z9 OTE O1\n[XIC I1 OTE O1\nXIC I99 OTE O1\nTON I0 5\nFOO I1 OTE O1').errors;
eq('errors', e.length, 7);
eq('names', P.parse('# I1 Pressure switch\n# O:0/1 Motor\nXIC I1 OTE O1').names, {I1: 'Pressure switch', O1: 'Motor'});
// process control (Chapter 14)
let s = P.pidSim({mode: 'P', Kp: 3, sp: 50, sp0: 20, amb: 20, K: 1, tau: 10, theta: 0.5, T: 150}).stats;
near('P offset = (SP − amb)/(1 + K·Kp)', s.offset, 30 / 4, 0.05);
s = P.pidSim({mode: 'PI', Kp: 3, Ki: 0.3, sp: 50, sp0: 20, amb: 20, K: 1, tau: 10, theta: 0.5, T: 150}).stats; near('PI no offset', s.offset, 0, 0.02);
s = P.pidSim({mode: 'PID', Kp: 3, Ki: 0.3, Kd: 2, sp: 50, sp0: 20, amb: 20, K: 1, tau: 10, theta: 1, T: 150}).stats; near('PID no offset', s.offset, 0, 0.02); eq('PID settles', s.tSettle != null, true);
s = P.pidSim({mode: 'ONOFF', db: 2, sp: 50, sp0: 20, amb: 20, K: 1, tau: 10, theta: 1, T: 150}).stats; eq('on/off hunts', s.ripple > 2, true);
const wide = P.pidSim({mode: 'ONOFF', db: 6, sp: 50, sp0: 20, amb: 20, K: 1, tau: 10, theta: 1, T: 150}).stats; eq('wider deadband ⇒ larger cycles', wide.ripple > s.ripple, true);
const hot = P.pidSim({mode: 'PI', Kp: 12, Ki: 3, sp: 50, sp0: 20, amb: 20, K: 1, tau: 10, theta: 2, T: 120}).stats; eq('high gain overshoots', hot.overshoot > 20, true);
// 4–20 mA, proportional band (Fig 14-16), memory (problem 20), size class
eq('12 mA', P.ma({mA: 12}).pct, 50); eq('75 % → 16 mA', P.ma({pct: 75}).mA, 16); eq('open loop', P.ma({mA: 0}).fault.startsWith('open'), true);
eq('band rows', P.band({sp: 500, pb: 80, cycle: 20}).map(q => [q.T, q.pct, q.on, q.mA]).slice(0, 3), [[540, 0, 0, 4], [530, 12.5, 2.5, 6], [520, 25, 5, 8]]);
eq('band mid', P.band({sp: 500, pb: 80, cycle: 20})[4].on, 10);
eq('8K × 16', P.memBits(8, 16), 131072); eq('6K × 8', P.memBits(6, 8), 49152); eq('6K × 32', P.memBits(6, 32), 196608);
eq('duty', [P.duty(200, 50), P.duty(200, 25), P.duty(200, 12.5)], [100, 50, 25]);
eq('size', [P.sizeClass(10), P.sizeClass(100), P.sizeClass(300), P.sizeClass(1000)].map(s => s.split(' ')[0]), ['nano', 'micro', 'medium', 'large']);
console.log(`${n - fail}/${n} PLC checks passed`);
process.exit(fail ? 1 : 0);
