/* PLC engine (course file "03-PLC": PLC overview + process control). A relay-ladder-logic interpreter with
   the scan cycle of the lecture (read inputs → execute the program rung by rung → update outputs),
   the instruction set of Table 1-1 (XIC XIO OTE OTL OTU TON TOF CTU CTD) plus RTO, RES, ONS, compares and MOV/ADD/SUB,
   and a closed-loop process simulator for on/off (with deadband) and P / PI / PD / PID control.
   Program text: one rung per line. Series = instructions side by side; a parallel branch = [ leg , leg ].
     [XIC I1 XIC I2 , XIC I3] OTE O1        ← Figure 1-20 (mixer)
   Addresses: I0–I15 inputs, O0–O15 outputs, B0–B63 bits, N0–N15 integers, T0–T15 timers (.EN .TT .DN .ACC .PRE),
   C0–C15 counters (.CU .CD .DN .ACC .PRE). Allen-Bradley forms such as I:0/1, O:0/2, B3:0/4, T4:0.DN are accepted.
   A line "# I1 Pressure switch" names an address; "// text" is a comment. Browser: EC.plccore; Node: require. */
(function(root){
'use strict';
const INS = ['XIC', 'XIO', 'ONS', 'EQU', 'NEQ', 'GRT', 'LES', 'GEQ', 'LEQ'];
const OUTS = ['OTE', 'OTL', 'OTU', 'TON', 'TOF', 'RTO', 'CTU', 'CTD', 'RES', 'MOV', 'ADD', 'SUB'];
const ARGS = {XIC: 1, XIO: 1, ONS: 1, EQU: 2, NEQ: 2, GRT: 2, LES: 2, GEQ: 2, LEQ: 2, OTE: 1, OTL: 1, OTU: 1, TON: 2, TOF: 2, RTO: 2, CTU: 2, CTD: 2, RES: 1, MOV: 2, ADD: 3, SUB: 3};
const HELP = {
  XIC: ['Examine if closed', 'true when the bit is 1 (normally-open contact)', 'XIC I1'],
  XIO: ['Examine if open', 'true when the bit is 0 (normally-closed contact)', 'XIO I2'],
  ONS: ['One-shot', 'passes power for one scan on a rising edge; needs a spare bit', 'XIC I0 ONS B9'],
  OTE: ['Output energize', 'bit = rung condition (non-retentive)', 'OTE O1'],
  OTL: ['Output latch', 'sets the bit when the rung is true; it stays on', 'OTL O2'],
  OTU: ['Output unlatch', 'clears a latched bit when the rung is true', 'OTU O2'],
  TON: ['Timer on-delay', 'DN turns on after the rung has been true for the preset (s)', 'TON T0 5'],
  TOF: ['Timer off-delay', 'DN stays on for the preset (s) after the rung goes false', 'TOF T1 3'],
  RTO: ['Retentive timer', 'like TON but keeps its time when the rung goes false; reset with RES', 'RTO T2 10'],
  CTU: ['Count up', 'adds 1 on each false→true change; DN when ACC ≥ preset', 'CTU C0 5'],
  CTD: ['Count down', 'subtracts 1 on each false→true change', 'CTD C0 5'],
  RES: ['Reset', 'clears a timer or counter (ACC = 0, bits off)', 'RES C0'],
  EQU: ['Equal', 'A = B', 'EQU C0.ACC 3'], NEQ: ['Not equal', 'A ≠ B', 'NEQ N0 0'], GRT: ['Greater than', 'A > B', 'GRT T0.ACC 2'],
  LES: ['Less than', 'A < B', 'LES N1 10'], GEQ: ['Greater or equal', 'A ≥ B', 'GEQ C0.ACC 2'], LEQ: ['Less or equal', 'A ≤ B', 'LEQ N0 5'],
  MOV: ['Move', 'dest = source', 'MOV 7 N0'], ADD: ['Add', 'dest = A + B', 'ADD N0 1 N0'], SUB: ['Subtract', 'dest = A − B', 'SUB N0 1 N0']
};

// ---------- addresses ----------
function addr(t){
  let s = String(t).trim().toUpperCase();
  let m;
  if ((m = s.match(/^I:\d+\/(\d+)$/))) return 'I' + m[1];
  if ((m = s.match(/^O:\d+\/(\d+)$/))) return 'O' + m[1];
  if ((m = s.match(/^B3:(\d+)\/(\d+)$/))) return 'B' + (+m[1] * 16 + +m[2]);
  if ((m = s.match(/^B3\/(\d+)$/))) return 'B' + m[1];
  if ((m = s.match(/^N7:(\d+)$/))) return 'N' + m[1];
  if ((m = s.match(/^T4:(\d+)(\.[A-Z]+)?$/))) return 'T' + m[1] + (m[2] || '');
  if ((m = s.match(/^C5:(\d+)(\.[A-Z]+)?$/))) return 'C' + m[1] + (m[2] || '');
  if ((m = s.match(/^([IOB])\/?(\d+)$/))) return m[1] + m[2];
  if ((m = s.match(/^Q(\d+)$/))) return 'O' + m[1];   // Pico / IEC style outputs Q1…
  if ((m = s.match(/^M(\d+)$/))) return 'B' + m[1];
  if ((m = s.match(/^([NTC])(\d+)(\.(EN|TT|DN|ACC|PRE|CU|CD))?$/))) return m[1] + m[2] + (m[3] || '');
  return null;
}
const isNum = t => /^-?\d+(\.\d+)?$/.test(String(t).trim());
const LIM = {I: 16, O: 16, B: 64, N: 16, T: 16, C: 16};
function checkAddr(a, kind, tok){
  if (!a) throw new Error(`“${tok}” is not an address`);
  const L = a[0], n = +a.slice(1).split('.')[0];
  if (n >= LIM[L]) throw new Error(`${a}: only ${L}0–${L}${LIM[L] - 1} exist`);
  if (kind === 'bit' && !/^[IOB]\d+$/.test(a) && !/^[TC]\d+\.(EN|TT|DN|CU|CD)$/.test(a)) throw new Error(`${tok} is not a bit (use I, O, B, or T0.DN, C0.DN…)`);
  if (kind === 'wbit' && !/^[OB]\d+$/.test(a) && !/^I\d+$/.test(a)) throw new Error(`${tok}: an output instruction writes O or B bits`);
  if (kind === 'tmr' && !/^T\d+$/.test(a)) throw new Error(`${tok}: a timer is T0–T15`);
  if (kind === 'ctr' && !/^C\d+$/.test(a)) throw new Error(`${tok}: a counter is C0–C15`);
  if (kind === 'tc' && !/^[TC]\d+$/.test(a)) throw new Error(`${tok}: RES needs a timer or counter`);
  if (kind === 'word' && !/^N\d+$/.test(a)) throw new Error(`${tok}: the destination is an N word`);
  return a;
}

// ---------- parser ----------
function tokenize(line){ return line.replace(/\[/g, ' [ ').replace(/\]/g, ' ] ').replace(/,/g, ' , ').replace(/\|/g, ' , ').trim().split(/\s+/).filter(Boolean); }
function parse(src){
  const rungs = [], names = {}, errors = [];
  String(src || '').split(/\n/).forEach((raw, li) => {
    let line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) return;
    if (line[0] === '#'){ const m = line.slice(1).trim().match(/^(\S+)\s+(.+)$/); if (m){ const a = addr(m[1]); if (a) names[a] = m[2].trim(); } return; }
    try { rungs.push(parseRung(line, li + 1)); } catch (e) { errors.push(`Line ${li + 1}: ${e.message}`); }
  });
  return {rungs, names, errors};
}
function parseRung(line, ln){
  const t = tokenize(line); let i = 0;
  const instr = () => {
    const op = t[i].toUpperCase();
    if (!ARGS[op]) throw new Error(`unknown instruction “${t[i]}”`);
    const n = ARGS[op], a = t.slice(i + 1, i + 1 + n);
    if (a.length < n || a.some(x => /^[\[\],]$/.test(x))) throw new Error(`${op} needs ${n} operand${n > 1 ? 's' : ''} (e.g. ${HELP[op][2]})`);
    i += 1 + n;
    const val = x => { if (isNum(x)) return +x; const q = addr(x); if (!q) throw new Error(`“${x}” is not a number or address`); return checkAddr(q, 'any', x); };
    let args;
    if (op === 'XIC' || op === 'XIO') args = [checkAddr(addr(a[0]), 'bit', a[0])];
    else if (op === 'ONS') args = [checkAddr(addr(a[0]), 'wbit', a[0])];
    else if (/^(EQU|NEQ|GRT|LES|GEQ|LEQ)$/.test(op)) args = a.map(val);
    else if (op === 'OTE' || op === 'OTL' || op === 'OTU') args = [checkAddr(addr(a[0]), 'wbit', a[0])];
    else if (/^(TON|TOF|RTO)$/.test(op)){ if (!isNum(a[1]) || +a[1] < 0) throw new Error(`${op} preset must be a number of seconds`); args = [checkAddr(addr(a[0]), 'tmr', a[0]), +a[1]]; }
    else if (op === 'CTU' || op === 'CTD'){ if (!isNum(a[1])) throw new Error(`${op} preset must be a number`); args = [checkAddr(addr(a[0]), 'ctr', a[0]), Math.round(+a[1])]; }
    else if (op === 'RES') args = [checkAddr(addr(a[0]), 'tc', a[0])];
    else if (op === 'MOV') args = [val(a[0]), checkAddr(addr(a[1]), 'word', a[1])];
    else args = [val(a[0]), val(a[1]), checkAddr(addr(a[2]), 'word', a[2])];
    return {op, args, out: OUTS.includes(op)};
  };
  const series = stop => {
    const items = [];
    while (i < t.length && !stop.includes(t[i])){
      if (t[i] === '['){ i++; const legs = [series([',', ']'])]; while (t[i] === ','){ i++; legs.push(series([',', ']'])); } if (t[i] !== ']') throw new Error('missing ]'); i++; items.push({op: 'BR', legs}); }
      else if (t[i] === ']' || t[i] === ',') throw new Error(`unexpected “${t[i]}”`);
      else items.push(instr());
    }
    return items;
  };
  const items = series([]);
  if (!items.length) throw new Error('empty rung');
  // outputs must come last at the top level (several outputs in a row share the rung condition)
  let k = items.length; while (k > 0 && items[k - 1].out) k--;
  if (k === items.length) throw new Error('the rung needs an output instruction at the end (OTE, OTL, TON, CTU …)');
  const cond = items.slice(0, k), outs = items.slice(k);
  const bad = x => x.op === 'BR' ? x.legs.some(l => l.some(bad)) : x.out;
  if (cond.some(bad)) throw new Error('an output instruction can only be at the end of the rung');
  return {cond, outs, line: ln, src: tokenize(line).join(' ').replace(/ ([\],]) /g, ' $1 ')};
}

// ---------- machine state and the scan ----------
function machine(){
  const m = {I: new Array(16).fill(0), O: new Array(16).fill(0), B: new Array(64).fill(0), N: new Array(16).fill(0),
    T: Array.from({length: 16}, () => ({EN: 0, TT: 0, DN: 0, ACC: 0, PRE: 0})), C: Array.from({length: 16}, () => ({CU: 0, CD: 0, DN: 0, ACC: 0, PRE: 0})),
    out: new Array(16).fill(0), scans: 0, time: 0, trace: []};
  return m;
}
function get(m, a){
  if (typeof a === 'number') return a;
  const L = a[0], [n, mem] = a.slice(1).split('.');
  if (L === 'T' || L === 'C'){ const s = m[L][+n]; return mem ? s[mem] : s.ACC; }
  return m[L][+n] || 0;
}
function set(m, a, v){ const L = a[0], n = +a.slice(1); m[L][n] = v; }
// one program scan: inputs → image, rungs in order (later rungs see bits written by earlier ones), outputs ← image
function scan(prog, m, dt, inputs){
  if (inputs) for (let k = 0; k < 16; k++) m.I[k] = inputs[k] ? 1 : 0;
  const hot = [];   // per rung: [true instructions...] for the display
  prog.rungs.forEach((r, ri) => {
    const lit = new Set();
    const evalS = (items, pin) => {
      let p = pin;
      for (const it of items){
        if (it.op === 'BR'){ let any = false; it.legs.forEach(l => { if (evalS(l, p)) any = true; }); p = any; continue; }
        const v = cond(it, m, p); if (v.lit) lit.add(it); p = p && v.ok;
        if (it.op === 'ONS') p = v.pass;
      }
      return p;
    };
    const rc = evalS(r.cond, true);
    r.outs.forEach(o => { if (runOut(o, m, rc, dt)) lit.add(o); });
    hot[ri] = {rc, lit};
  });
  for (let k = 0; k < 16; k++) m.out[k] = m.O[k];
  m.scans++; m.time += dt;
  return hot;
}
function cond(it, m, pin){
  const [a, b] = it.args;
  switch (it.op){
    case 'XIC': { const v = !!get(m, a); return {ok: v, lit: v}; }
    case 'XIO': { const v = !get(m, a); return {ok: v, lit: v}; }
    case 'ONS': { const prev = get(m, a); set(m, a, pin ? 1 : 0); const pass = pin && !prev; return {ok: true, pass, lit: pass}; }
    case 'EQU': { const v = get(m, a) === get(m, b); return {ok: v, lit: v}; }
    case 'NEQ': { const v = get(m, a) !== get(m, b); return {ok: v, lit: v}; }
    case 'GRT': { const v = get(m, a) > get(m, b); return {ok: v, lit: v}; }
    case 'LES': { const v = get(m, a) < get(m, b); return {ok: v, lit: v}; }
    case 'GEQ': { const v = get(m, a) >= get(m, b); return {ok: v, lit: v}; }
    case 'LEQ': { const v = get(m, a) <= get(m, b); return {ok: v, lit: v}; }
  }
  return {ok: false, lit: false};
}
function runOut(o, m, rc, dt){
  const [a, b, c] = o.args;
  switch (o.op){
    case 'OTE': set(m, a, rc ? 1 : 0); return rc;
    case 'OTL': if (rc) set(m, a, 1); return rc;
    case 'OTU': if (rc) set(m, a, 0); return rc;
    case 'TON': { const t = m.T[+a.slice(1)]; t.PRE = b; t.EN = rc ? 1 : 0;
      if (rc){ if (!t.DN){ t.ACC = Math.min(b, t.ACC + dt); } t.DN = t.ACC >= b - 1e-9 ? 1 : 0; t.TT = t.DN ? 0 : 1; } else { t.ACC = 0; t.DN = 0; t.TT = 0; }
      return rc; }
    case 'RTO': { const t = m.T[+a.slice(1)]; t.PRE = b; t.EN = rc ? 1 : 0;
      if (rc && !t.DN) t.ACC = Math.min(b, t.ACC + dt); t.DN = t.ACC >= b - 1e-9 ? 1 : 0; t.TT = rc && !t.DN ? 1 : 0; return rc; }
    case 'TOF': { const t = m.T[+a.slice(1)]; t.PRE = b; t.EN = rc ? 1 : 0;
      if (rc){ t.DN = 1; t.ACC = 0; t.TT = 0; } else if (t.DN){ t.ACC = Math.min(b, t.ACC + dt); if (t.ACC >= b - 1e-9){ t.DN = 0; t.TT = 0; } else t.TT = 1; }
      return rc; }
    case 'CTU': { const k = m.C[+a.slice(1)]; k.PRE = b; if (rc && !k.CU) k.ACC++; k.CU = rc ? 1 : 0; k.DN = k.ACC >= b ? 1 : 0; return rc; }
    case 'CTD': { const k = m.C[+a.slice(1)]; k.PRE = b; if (rc && !k.CD) k.ACC--; k.CD = rc ? 1 : 0; k.DN = k.ACC >= b ? 1 : 0; return rc; }
    case 'RES': if (rc){ const L = a[0], s = m[L][+a.slice(1)]; s.ACC = 0; s.DN = 0; if (L === 'T'){ s.TT = 0; s.EN = 0; } } return rc;
    case 'MOV': if (rc) set(m, b, get(m, a)); return rc;
    case 'ADD': if (rc) set(m, c, get(m, a) + get(m, b)); return rc;
    case 'SUB': if (rc) set(m, c, get(m, a) - get(m, b)); return rc;
  }
  return false;
}
// the Boolean expression of a rung, e.g. O1 = (I1·I2 + I3)
function expr(r){
  const s = items => items.map(it => it.op === 'BR' ? (it.legs.length > 1 ? '(' + it.legs.map(s).join(' + ') + ')' : s(it.legs[0])) : it.op === 'XIC' ? it.args[0] : it.op === 'XIO' ? it.args[0] + '′' : it.op === 'ONS' ? '↑' : `[${it.args[0]} ${({EQU: '=', NEQ: '≠', GRT: '>', LES: '<', GEQ: '≥', LEQ: '≤'})[it.op]} ${it.args[1]}]`).join('·') || '1';
  return s(r.cond);
}
// every input combination of a purely combinational program (only XIC/XIO on I, OTE outputs)
function truth(prog){
  const ins = new Set(), outs = [];
  const walk = items => items.forEach(it => { if (it.op === 'BR') it.legs.forEach(walk); else if (/^I\d+$/.test(it.args[0])) ins.add(it.args[0]); });
  let comb = true;
  prog.rungs.forEach(r => { walk(r.cond); r.outs.forEach(o => { if (o.op !== 'OTE') comb = false; else if (!outs.includes(o.args[0])) outs.push(o.args[0]); });
    const chk = items => items.forEach(it => { if (it.op === 'BR') it.legs.forEach(chk); else if (it.op !== 'XIC' && it.op !== 'XIO') comb = false; }); chk(r.cond); });
  const I = [...ins].sort((a, b) => +a.slice(1) - +b.slice(1));
  if (!comb || I.length > 6 || !outs.length) return null;
  const rows = [];
  for (let k = 0; k < 1 << I.length; k++){
    const m = machine(), inp = new Array(16).fill(0);
    I.forEach((a, j) => { inp[+a.slice(1)] = (k >> (I.length - 1 - j)) & 1; });
    scan(prog, m, 0.1, inp); scan(prog, m, 0.1, inp);
    rows.push([I.map(a => inp[+a.slice(1)]), outs.map(o => get(m, o))]);
  }
  return {ins: I, outs, rows};
}

// ---------- process control: on/off with deadband, P / PI / PD / PID ----------
// process: first-order lag with gain K, time constant τ and optional dead time θ:  τ ẏ = −(y − y_amb) + K u(t − θ) + d
function pidSim(a){
  const T = a.T || 120, dt = a.dt || 0.05, n = Math.round(T / dt);
  const K = a.K ?? 1, tau = a.tau ?? 10, theta = a.theta || 0, amb = a.amb ?? 20, sp0 = a.sp0 ?? amb, sp1 = a.sp ?? 50, tStep = a.tStep ?? 5;
  const mode = a.mode || 'PID', Kp = a.Kp ?? 2, Ki = a.Ki ?? 0.2, Kd = a.Kd ?? 0, db = a.db ?? 2, umax = a.umax ?? 100, umin = a.umin ?? 0;
  const dist = a.dist || 0, tDist = a.tDist ?? T * 0.6;
  const lag = Math.max(0, Math.round(theta / dt)), buf = new Array(lag + 1).fill(0);
  let y = a.y0 ?? amb, I = 0, ePrev = null, onoff = 0, u = 0;
  const t = [], Y = [], U = [], S = [];
  for (let k = 0; k <= n; k++){
    const tt = k * dt, sp = tt >= tStep ? sp1 : sp0, e = sp - y;
    if (mode === 'ONOFF'){
      if (y < sp - db / 2) onoff = 1; else if (y > sp + db / 2) onoff = 0;
      u = onoff ? umax : umin;
    } else {
      const useI = mode === 'PI' || mode === 'PID', useD = mode === 'PD' || mode === 'PID';
      const D = useD && ePrev != null ? (e - ePrev) / dt : 0;
      let uu = (a.bias || 0) + Kp * e + (useI ? Ki * I : 0) + (useD ? Kd * D : 0);
      // anti-windup: only integrate while the output is not saturated in the same direction
      if (useI && !((uu >= umax && e > 0) || (uu <= umin && e < 0))) I += e * dt;
      uu = (a.bias || 0) + Kp * e + (useI ? Ki * I : 0) + (useD ? Kd * D : 0);
      u = Math.max(umin, Math.min(umax, uu)); ePrev = e;
    }
    buf.push(u); const ud = buf.shift();
    t.push(tt); Y.push(y); U.push(u); S.push(sp);
    const d = tt >= tDist ? dist : 0;
    y += dt * (-(y - amb) + K * ud + d) / tau;
  }
  // step-response figures for the set-point step (before the disturbance)
  const iS = Math.ceil(tStep / dt), iD = Math.min(n, Math.floor(tDist / dt) - 1), step = sp1 - sp0;
  let peak = -Infinity, tPeak = 0, tSettle = null, tRise = null;
  for (let k = iS; k <= iD; k++){ if ((Y[k] - sp0) * Math.sign(step || 1) > peak){ peak = (Y[k] - sp0) * Math.sign(step || 1); tPeak = t[k] - tStep; } if (tRise == null && Math.abs(Y[k] - sp0) >= 0.9 * Math.abs(step)) tRise = t[k] - tStep; }
  for (let k = iD; k >= iS; k--) if (Math.abs(Y[k] - sp1) > 0.02 * Math.abs(step || 1)){ tSettle = k === iD ? null : t[k + 1] - tStep; break; }
  if (tSettle === null && Math.abs(Y[iD] - sp1) <= 0.02 * Math.abs(step || 1)) tSettle = 0;
  const yEnd = Y[iD], over = step ? Math.max(0, (peak - Math.abs(step)) / Math.abs(step) * 100) : 0;
  // amplitude of cycling over the last 20 % before the disturbance (on/off hunting)
  let lo = Infinity, hi = -Infinity; for (let k = Math.round(iS + (iD - iS) * 0.6); k <= iD; k++){ lo = Math.min(lo, Y[k]); hi = Math.max(hi, Y[k]); }
  const uSS = (sp1 - amb) / K;
  return {t, y: Y, u: U, sp: S, stats: {overshoot: over, tPeak, tRise, tSettle, offset: sp1 - yEnd, yEnd, ripple: hi - lo, uSS, yFinal: Y[n]}};
}
// 4–20 mA scaling (Figure 14-14 / 14-16)
function ma(a){
  const lo = a.lo ?? 0, hi = a.hi ?? 100;
  if (a.mA != null){ const pct = (a.mA - 4) / 16 * 100; return {pct, val: lo + (hi - lo) * pct / 100, mA: a.mA, fault: a.mA < 3.8 ? 'open circuit (below 4 mA)' : a.mA > 20.5 ? 'over range' : 'ok'}; }
  const pct = a.val != null ? (a.val - lo) / (hi - lo) * 100 : a.pct;
  return {pct, val: lo + (hi - lo) * pct / 100, mA: 4 + 16 * pct / 100, fault: pct < 0 || pct > 100 ? 'outside the range' : 'ok'};
}
// proportional band table for time-proportioning control (Figure 14-16)
function band(a){
  const sp = a.sp ?? 500, pb = a.pb ?? 80, cyc = a.cycle ?? 20, step = a.step || pb / 8, rows = [];
  for (let T = sp + pb / 2; T >= sp - pb / 2 - 1e-9; T -= step){ const pct = Math.max(0, Math.min(100, (sp + pb / 2 - T) / pb * 100)); rows.push({T, pct, on: cyc * pct / 100, off: cyc * (1 - pct / 100), mA: 4 + 16 * pct / 100}); }
  return rows;
}
// memory size: words × K × 1024 × bits per word (Chapter 1, problem 20)
const memBits = (kWords, bits) => kWords * 1024 * bits;
// time proportioning: average power from a heater duty cycle (Figure 14-15)
const duty = (P, pct) => P * pct / 100;
// PLC size class by I/O count (Section 1.6)
const sizeClass = n => n < 15 ? 'nano (< 15 I/O)' : n <= 128 ? 'micro (15–128 I/O)' : n <= 512 ? 'medium (128–512 I/O)' : 'large (> 512 I/O)';

const P = {INS, OUTS, ARGS, HELP, addr, parse, machine, scan, get, expr, truth, pidSim, ma, band, memBits, duty, sizeClass};
root.plccore = P;
if (typeof module !== 'undefined') module.exports = P;
})(typeof window !== 'undefined' ? (window.EC = window.EC || {}) : this);
