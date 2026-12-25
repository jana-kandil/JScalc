/* The code editor of the Database screen, with the habits of Visual Studio, on CodeMirror 6 (vendor/codemirror):
   suggestions, closing of brackets and quotes, live errors with fixes, hover help, folding, find, several cursors, formatting.
   Every typed letter lights up and every deleted one burns away.
   EC.codeEditor(host, opt) turns an empty element into an editor. The element then has .value, .insert(text), .selected and sends "input".
   opt = {label, lang: 'sql' | 'alg', dialect(), env(), check(text) → [{from, to, msg, warn, fix}], run(), format(text), status: element, hint} */
(function(){
'use strict';
const EC = window.EC, SN = EC.sqlsense;
let lib = null;
const load = () => lib || (lib = new Promise((ok, no) => { if (window.CM6) return ok(window.CM6); const s = document.createElement('script'); s.src = 'vendor/codemirror/codemirror.min.js'; s.onload = () => ok(window.CM6); s.onerror = () => { lib = null; s.remove(); no(new Error('The editor did not load')); }; document.head.appendChild(s); }));
const still = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- light: drawn over the text in its own layer, so the text itself is never touched ---------- */
function light(view, update){
  if (still.matches || !update.docChanged || !update.transactions.some(t => t.isUserEvent('input') || t.isUserEvent('delete') || t.isUserEvent('undo') || t.isUserEvent('redo') || t.isUserEvent('move'))) return;
  const jobs = []; update.changes.iterChanges((fa, ta, fb, tb, ins) => jobs.push({del: update.startState.sliceDoc(fa, Math.min(ta, fa + 200)), from: fb, to: tb, ins: ins.length}));
  view.requestMeasure({
    read(v){
      const box = v.scrollDOM.getBoundingClientRect(), ox = v.scrollDOM.scrollLeft - box.left, oy = v.scrollDOM.scrollTop - box.top, out = [], len = v.state.doc.length;
      const at = (p, side) => { const c = p <= len ? v.coordsAtPos(p, side) : null; return c && {x: c.left + ox, y: c.top + oy, h: c.bottom - c.top}; };
      for (const j of jobs.slice(0, 20)){
        if (j.ins) for (let p = j.from, n = 0; p < j.to && p <= len && n < 40; n++){ const L = v.state.doc.lineAt(p), e = Math.min(L.to, j.to), t = v.state.sliceDoc(p, e), c = t.trim() && at(p, 1); if (c) out.push(Object.assign(c, {t})); p = L.to + 1; }
        else if (j.del.trim()){ const c = at(j.from, 1); if (c) out.push(Object.assign(c, {t: j.del.split('\n')[0].slice(0, 80), gone: true})); }
      }
      return out;
    },
    write(list, v){
      let lay = v.scrollDOM.querySelector('.cm-light'); if (!lay){ lay = document.createElement('div'); lay.className = 'cm-light'; lay.setAttribute('aria-hidden', 'true'); v.scrollDOM.appendChild(lay); }
      for (const j of list){ while (lay.childNodes.length > 60) lay.firstChild.remove(); const s = document.createElement('span'); s.className = j.gone ? 'gone' : 'lit'; s.textContent = j.t; s.style.cssText = `left:${j.x}px;top:${j.y}px;height:${j.h}px;line-height:${j.h}px`; lay.appendChild(s); s.addEventListener('animationend', () => s.remove()); }
    }
  });
}

function build(M, host, o){
  const {EditorView: V, EditorState, keymap, Prec, StateField, StateEffect} = M, alg = o.lang === 'alg', dialect = new M.Compartment(), D = {mssql: M.MSSQL, mysql: M.MySQL, oracle: M.PLSQL, sqlite: M.SQLite};
  const env = () => Object.assign({S: {tables: []}, views: [], d: 'mssql'}, o.env && o.env());
  let quiet = false, exact = false;

  /* "<" writes "<>" with the cursor inside. The next key decides: > or Tab keeps it, anything else takes the > back. */
  const mark = StateEffect.define(), ltgt = StateField.define({create: () => -1, update(v, tr){ for (const e of tr.effects) if (e.is(mark)) return e.value; if (v < 0) return v; if (tr.docChanged) v = tr.changes.mapPos(v, 1); return tr.state.selection.main.empty && tr.state.selection.main.head === v && tr.state.sliceDoc(v, v + 1) === '>' ? v : -1; }});
  const angle = V.inputHandler.of((view, from, to, t) => {
    if (t.length !== 1 || view.composing) return false; const s = view.state, p = s.field(ltgt); if (s.selection.ranges.length > 1) return false;
    if (p >= 0 && from === p && to === p){
      if (t === '>'){ view.dispatch({selection: {anchor: p + 1}, effects: mark.of(-1), userEvent: 'input.type'}); return true; }
      view.dispatch({changes: {from: p, to: p + 1, insert: t}, selection: {anchor: p + 1}, effects: mark.of(-1), userEvent: 'input.type', scrollIntoView: true}); return true;
    }
    if (t === '<' && from === to && !inText(s, from) && !/[<>=]/.test(s.sliceDoc(from, from + 1))){ view.dispatch({changes: {from, insert: '<>'}, selection: {anchor: from + 1}, effects: mark.of(from + 1), userEvent: 'input.type', scrollIntoView: true}); return true; }
    if (alg && t === '-' && s.sliceDoc(from - 1, from) === '<'){ view.dispatch({changes: {from: from - 1, to, insert: '←'}, selection: {anchor: from}, userEvent: 'input.type'}); return true; }
    return false;
  });
  const inText = (s, p) => !!SN.scope(s.doc.toString(), p).inside;
  const keepPair = v => { const p = v.state.field(ltgt); if (p < 0) return false; v.dispatch({selection: {anchor: p + 1}, effects: mark.of(-1)}); return true; };
  const eraseAngle = v => { const p = v.state.field(ltgt); if (p < 0) return false; v.dispatch({changes: {from: p - 1, to: p + 1}, effects: mark.of(-1), userEvent: 'delete.backward'}); return true; };
  /* Tab steps over a closing bracket or quote, like Visual Studio; otherwise it indents */
  const stepOut = v => { const s = v.state, r = s.selection.main; if (!r.empty) return false; const c = s.sliceDoc(r.head, r.head + 1); if (!/[)\]'"]/.test(c) || !s.sliceDoc(s.doc.lineAt(r.head).from, r.head).trim()) return false; v.dispatch({selection: {anchor: r.head + 1}}); return true; };

  const algWords = [['σ', 'select rows', 'sigma select'], ['π', 'choose columns', 'pi project'], ['ρ', 'rename', 'rho rename'], ['⋈', 'join', 'join'], ['∪', 'union', 'union'], ['∩', 'intersection', 'intersect'], ['−', 'difference', 'minus'], ['×', 'product', 'product cross times'], ['÷', 'division', 'divide'], ['⟕', 'left outer join', 'left'], ['⟖', 'right outer join', 'right'], ['⟗', 'full outer join', 'full'], ['ℱ', 'group and count', 'aggregate function group']];
  const source = c => {
    const text = c.state.doc.toString(), e = env();
    if (alg){ const w = c.matchBefore(/[\p{L}_][\p{L}\p{N}_]*/u), d = c.matchBefore(/[\p{L}_][\p{L}\p{N}_]*\.[\p{L}\p{N}_]*/u); if (d){ const n = d.text.split('.')[0], t = EC.dbcore.findT(e.S, n); return t ? {from: d.from + n.length + 1, options: t.cols.map(k => ({label: k.name, type: 'property', detail: k.type.toLowerCase()}))} : null; } if (!w && !c.explicit) return null; const from = w ? w.from : c.pos, seen = new Set(), L = [];
      e.S.tables.forEach(t => L.push({label: t.name, type: 'class', detail: `${t.cols.length} columns`, boost: 2})); e.S.tables.forEach(t => t.cols.forEach(k => { if (!seen.has(k.name)){ seen.add(k.name); L.push({label: k.name, type: 'property', detail: t.name}); } })); algWords.forEach(a => a[2].split(' ').forEach(x => L.push({label: x, displayLabel: `${x}  ${a[0]}`, type: 'keyword', detail: a[1], apply: a[0] + ' '}))); exact = !!w && L.some(x => x.label.toLowerCase() === w.text.toLowerCase()); return {from, options: L}; }
    const r = SN.complete(text, c.pos, e, c.explicit); exact = !!(r && r.exact); if (!r) return null;
    return {from: r.from, options: r.options.map(x => { const k = {label: x.label, type: x.type, detail: x.detail, boost: x.boost}; if (x.info) k.info = x.info; if (x.snippet) k.apply = M.snippet(x.snippet); else k.apply = (v, cc, f, t) => { const s = x.apply || x.label, go = x.type === 'keyword' && !/^(\*|NULL|END|COMMIT|ROLLBACK)$/.test(s) && v.state.sliceDoc(t, t + 1) !== ' ' ? ' ' : ''; v.dispatch({changes: {from: f, to: t, insert: s + go}, selection: {anchor: f + s.length + go.length}, userEvent: 'input.complete', scrollIntoView: true}); if (go) M.startCompletion(v); }; return k; })};
  };
  /* function help above the cursor */
  const sig = M.showTooltip.compute(['doc', 'selection'], s => { if (alg) return null; const p = s.selection.main.head, g = SN.signature(s.doc.toString(), p); if (!g) return null; return {pos: p, above: true, create(){ const d = document.createElement('div'); d.className = 'cm-sig'; d.append(g.name + '('); g.args.forEach((a, i) => { if (i) d.append(', '); const b = document.createElement(i === g.active ? 'b' : 'span'); b.textContent = a; d.append(b); }); d.append(')'); const n = document.createElement('div'); n.textContent = g.doc; d.append(n); return {dom: d}; }}; });
  const hov = M.hoverTooltip((v, pos) => { const h = SN.hover(v.state.doc.toString(), pos, env().S); return h && {pos: h.from, end: h.to, above: true, create(){ const d = document.createElement('div'); d.className = 'cm-hov'; const b = document.createElement('b'); b.textContent = h.title; d.append(b); h.lines.forEach(l => { const x = document.createElement('div'); x.textContent = l; d.append(x); }); return {dom: d}; }}; });
  const lint = o.check ? [M.linter(async v => { const t = v.state.doc.toString(), L = await o.check(t); if (v.state.doc.toString() !== t) return []; const n = t.length; return L.map(x => { const from = Math.max(0, Math.min(x.from, n)), to = Math.max(from, Math.min(x.to, n)); return {from, to, severity: x.warn ? 'warning' : 'error', message: x.msg, actions: x.fix ? [{name: `Change to ${x.fix}`, apply(w, f, e){ w.dispatch({changes: {from: f, to: e, insert: x.fix}, userEvent: 'input.fix'}); }}] : []}; }); }, {delay: 700}), M.lintGutter()] : [];
  const cls = M.tagHighlighter([[M.tags.keyword, 'k'], [M.tags.operatorKeyword, 'k'], [M.tags.typeName, 't'], [M.tags.standard(M.tags.name), 't'], [M.tags.string, 's'], [M.tags.special(M.tags.string), 'q'], [M.tags.comment, 'c'], [M.tags.number, 'n'], [M.tags.bool, 'n'], [M.tags.null, 'k'], [M.tags.operator, 'o']].map(([tag, c]) => ({tag, class: 'tk-' + c})));
  const algLang = () => M.StreamLanguage.define({token(st){ if (st.eatSpace()) return null; if (st.match(/^--.*/)) return 'comment'; if (st.match(/^'[^']*'?/)) return 'string'; if (st.match(/^\d+(\.\d+)?/)) return 'number'; if (st.match(/^[σπρ⋈∪∩−×÷⟕⟖⟗⋉▷ℱ←→*]/u) || st.match(/^(AND|OR|NOT)\b/i)) return 'keyword'; if (st.match(/^[<>=≠≤≥!]+/)) return 'operator'; if (st.match(/^[\p{L}_][\p{L}\p{N}_]*/u)) return null; st.next(); return null; }, languageData: {closeBrackets: {brackets: ['(', '[', "'"]}}});
  const lang = () => alg ? algLang() : M.sql({dialect: D[o.dialect ? o.dialect() : 'mssql'] || M.MSSQL});
  const chord = (a, f) => ({key: `Ctrl-k Ctrl-${a}`, mac: `Mod-k Mod-${a}`, run: f, preventDefault: true}), fmt = v => { if (!o.format) return false; const t = v.state.doc.toString(), n = o.format(t); if (n !== t) v.dispatch({changes: {from: 0, to: t.length, insert: n}, selection: {anchor: Math.min(v.state.selection.main.head, n.length)}, userEvent: 'format'}); return true; };
  const run = () => { if (o.run) o.run(); return true; };
  const nav = v => { const s = v.state, st = o.status; if (!st) return; const r = s.selection.main, L = s.doc.lineAt(r.head), n = M.diagnosticCount(s), w = s.selection.ranges.length; st.querySelector('[data-ln]').textContent = `Ln ${L.number}, Col ${r.head - L.from + 1}${r.empty ? '' : ` (${r.to - r.from} selected)`}${w > 1 ? `, ${w} cursors` : ''}`; const b = st.querySelector('[data-er]'); if (b){ let e = 0, wn = 0; M.forEachDiagnostic(s, d => { d.severity === 'error' ? e++ : wn++; }); b.textContent = n ? [e && `${e} error${e > 1 ? 's' : ''}`, wn && `${wn} warning${wn > 1 ? 's' : ''}`].filter(Boolean).join(', ') : 'No errors'; b.classList.toggle('bad', !!e); b.disabled = !n; } };
  const view = new V({parent: host, state: EditorState.create({doc: host._v || '', extensions: [
    Prec.highest(keymap.of([
      {key: 'Enter', run: v => { if (v.state.field(ltgt) >= 0) keepPair(v); if (exact && M.completionStatus(v.state) === 'active') M.closeCompletion(v); return false; }}, {key: 'Tab', run: v => keepPair(v) || M.acceptCompletion(v) || false}, {key: 'ArrowRight', run: keepPair}, {key: 'Backspace', run: eraseAngle},
      {key: 'Mod-Enter', run}, {key: 'F5', run, preventDefault: true}, {key: 'F8', run: M.nextDiagnostic}])),
    Prec.high(keymap.of([chord('c', M.lineComment), chord('u', M.lineUncomment), chord('d', fmt), chord('f', fmt), {key: 'Shift-Alt-f', run: fmt}, {key: 'Mod-d', run: M.copyLineDown, preventDefault: true}, {key: 'Mod-l', run: M.deleteLine, preventDefault: true}, {key: 'Shift-Alt-.', run: M.selectNextOccurrence}, {key: 'Shift-Alt-;', run: M.selectSelectionMatches}, {key: 'Mod-h', run: M.openSearchPanel, preventDefault: true}])),
    M.lineNumbers(), M.foldGutter(), M.highlightSpecialChars(), M.history(), M.drawSelection(), M.dropCursor(), EditorState.allowMultipleSelections.of(true), M.rectangularSelection(), M.crosshairCursor(), M.highlightActiveLine(), M.highlightActiveLineGutter(), M.bracketMatching(), M.highlightSelectionMatches(), M.search({top: true}), M.indentUnit.of('  '), ltgt, angle, M.closeBrackets(),
    dialect.of(lang()), M.syntaxHighlighting(cls), M.autocompletion({override: [source], activateOnTypingDelay: 60, maxRenderedOptions: 60}), sig, alg ? [] : hov, lint, o.hint ? M.placeholder(o.hint) : [],
    keymap.of([...M.closeBracketsKeymap, {key: 'Tab', run: stepOut}, ...M.completionKeymap, ...M.searchKeymap.filter(k => k.key !== 'Mod-d'), ...M.historyKeymap, ...M.foldKeymap, ...M.lintKeymap, ...M.defaultKeymap, M.indentWithTab]),
    V.contentAttributes.of({'aria-label': o.label || 'Code', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off'}),
    V.updateListener.of(u => { if (u.docChanged && !quiet){ host.dispatchEvent(new Event('input')); light(u.view, u); } nav(u.view); })
  ]})});
  host._view = view; host.format = () => fmt(view); host.find = () => { view.focus(); M.openSearchPanel(view); }; host.errors = () => M.openLintPanel(view); host.recheck = () => M.forceLinting(view); host.redialect = () => view.dispatch({effects: dialect.reconfigure(lang())});
  host._set = t => { quiet = true; view.dispatch({changes: {from: 0, to: view.state.doc.length, insert: t}, selection: {anchor: 0}}); quiet = false; }; nav(view); return view;
}

EC.codeEditor = (host, o) => {
  host.classList.add('dbed'); host._v = ''; const none = () => {}; let started = null, area = null;
  for (const k of ['format', 'find', 'errors', 'recheck', 'redialect']) host[k] = none;
  Object.defineProperties(host, {
    value: {get: () => host._view ? host._view.state.doc.toString() : area ? area.value : host._v, set(t){ t = String(t).replace(/\r\n?/g, '\n'); if (host._view) host._set(t); else if (area) area.value = t; else host._v = t; }},
    selected: {get: () => { const v = host._view; if (v){ const r = v.state.selection.main; return v.state.sliceDoc(r.from, r.to); } return area ? area.value.slice(area.selectionStart, area.selectionEnd) : ''; }}
  });
  host.insert = (t, back = 0) => { const v = host._view; if (v){ const r = v.state.selection.main; v.dispatch({changes: {from: r.from, to: r.to, insert: t}, selection: {anchor: r.from + t.length - back}, userEvent: 'input', scrollIntoView: true}); } else if (area){ area.setRangeText(t, area.selectionStart, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input', {bubbles: true})); } };
  host.focus = () => { if (host._view) host._view.focus(); else if (area) area.focus(); };
  /* called when the editor is first shown; without the library it is a plain text box */
  host.start = () => started || (started = load().then(M => build(M, host, o), () => { area = document.createElement('textarea'); area.className = 'inp mono'; area.value = host._v; area.spellcheck = false; area.setAttribute('aria-label', o.label || 'Code'); host.appendChild(area); area.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)){ e.preventDefault(); o.run && o.run(); } }); }));
  return host;
};
})();
