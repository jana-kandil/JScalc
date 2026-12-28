/* One screen for every family of formula calculators: a tab per topic, a problem picker, inputs, live worked solution.
   EC.sheet({app, pre, P, title, exName, hint, engine, draw}) builds it inside #v-<app> and returns {P, solveWith, item, solveItem}.
   Field types: n number · e number with SI prefix (4.7k) · l list · le list with prefixes · p rows · t text · s:a|b select · c checkbox */
(function(){
'use strict';
const {$, $$} = EC, X = EC.esolve, f = EC.mechcalc.f;
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const plainNum = x => { let v; try { v = Number(window.math ? math.evaluate(x.replace(/−/g, '-').replace(/×/g, '*')) : x); } catch (e) { v = NaN; } if (!isFinite(v)) throw new Error(`“${x}” is not a number`); return v; };
const si = x => { const v = X.parseVal(x); return isFinite(v) && /^[−+-]?[\d.]+(e[+-]?\d+)?\s*[a-zµμΩ]*$/i.test(x.trim()) ? v : plainNum(x); };
const trimNum = x => { const a = Math.abs(x); if (!a || (a >= 1 && a < 1000)) return String(+x.toPrecision(12)); const p = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'u'], [1e-9, 'n'], [1e-12, 'p']].find(q => a >= q[0] * .99999999); return p ? +(x / p[0]).toPrecision(12) + p[1] : String(x); };
function parse(type, s){
  s = String(s ?? '').trim();
  if (type === 't' || (type && type.startsWith('s:'))) return s;
  if (s === '') return undefined;
  if (type === 'e') return si(s);
  if (type === 'l') return s.split(/[,\s]+/).filter(Boolean).map(plainNum);
  if (type === 'le') return s.split(/[,;]+|\s+(?=[\d.])/).map(q => q.trim()).filter(Boolean).map(si);
  if (type === 'p') return s.split(/[;\n]+/).map(r => r.trim()).filter(Boolean).map(r => r.split(/[,\s]+/).filter(Boolean).map(plainNum));
  return plainNum(s);
}
const show = (type, v) => v == null ? '' : type === 'e' ? trimNum(v) : type === 'l' ? v.join(', ') : type === 'le' ? v.map(trimNum).join(', ') : type === 'p' ? v.map(r => r.join(', ')).join('; ') : String(v);
// S_y, K_t, V_ref … written with real subscripts (never inside tags or code)
const sub = s => String(s).replace(/<code>.*?<\/code>|<[^>]*>|([\p{L}∂ℛ′])_([\p{L}\p{N}]+)/gu, (m, a, b) => b ? `${a}<sub>${b}</sub>` : m);
// one result: [key, label, unit, scale | 'e', digits, abs] → text
const fmtV = (x, [, , u, sc, sig, abs]) => typeof x === 'boolean' ? (x ? 'yes' : 'no') : typeof x !== 'number' ? esc(x) : sc === 'e' ? X.unit(abs ? Math.abs(x) : x, u) : f((abs ? Math.abs(x) : x) * (sc === 100 ? 100 : 1), sig || 4) + (u ? ` <i>${u}</i>` : '');

function sheet(o){
  const {app, pre, P} = o, id = n => `#${pre}${n}`, TOP = Object.keys(P), root = $('#v-' + app), first = TOP[0];
  let cur = EC.store.get(app, null); if (!cur || typeof cur !== 'object') cur = {}; cur.item = cur.item || {}; cur.vals = cur.vals || {}; if (!P[cur.top]) cur.top = first;
  root.innerHTML = `<div class="tabs" id="${pre}tabs" role="tablist">${TOP.map(k => `<button role="tab" data-t="${k}">${P[k].name}</button>`).join('')}</div>
<div class="mwrap"><div class="mside scroll"><div class="mitems" id="${pre}items"></div><div id="${pre}form" class="mform"></div></div>
<div class="mout scroll paper"><div id="${pre}bar"></div><div id="${pre}sum" class="msum" aria-live="polite"></div><div id="${pre}draw"></div><div class="eout" id="${pre}res"></div></div></div>`;
  const item = () => { const t = P[cur.top]; return t.items.find(i => i.id === cur.item[cur.top]) || t.items[0]; };
  const exec = (it, v) => { const args = it.build ? it.build(v) : v, r = it.run ? it.run(v) : o.engine[it.fn](args); return {r, args}; };
  EC.share.bar($(id('bar')), () => [$(id('sum')), $(id('res'))], () => `${o.title}: ${item().name}`, () => { const s = $(id('draw') + ' svg'); return s ? s.outerHTML : ''; });

  function renderForm(){
    $$(id('tabs') + ' button').forEach(b => { b.setAttribute('aria-selected', b.dataset.t === cur.top); });
    const it = item(), t = P[cur.top], vals = cur.vals[it.id] || it.ex[0][1];
    $(id('items')).innerHTML = t.items.map(i => `<button class="btn sm" aria-pressed="${i.id === it.id}" data-i="${i.id}">${sub(i.name)}</button>`).join('');
    $(id('form')).innerHTML = `<label class="field wide">${o.exName || 'Example'}<select class="inp" id="${pre}ex"><option value="">— load an example —</option>${it.ex.map((e, k) => `<option value="${k}">${esc(e[0])}</option>`).join('')}</select></label>` +
      it.fields.map(([k, l, u, ty]) => {
        if (ty === 'c') return `<label class="mchk wide"><input type="checkbox" data-k="${k}" ${vals[k] ? 'checked' : ''}> ${sub(l)}</label>`;
        if (ty && ty.startsWith('s:')){ const L = ty.slice(2).split('|'); return `<label class="field${L.some(q => q.length > 22) ? ' wide' : ''}">${sub(l)}<select class="inp" data-k="${k}">${L.map(q => `<option ${String(vals[k] ?? '') === q ? 'selected' : ''} value="${q}">${q || '—'}</option>`).join('')}</select></label>`; }
        const big = ty === 'p' || ty === 'l';
        return `<label class="field${big || ty === 't' || ty === 'le' ? ' wide' : ''}"><span>${sub(l)}${u ? ` <span class="u">[${u}]</span>` : ''}</span>${big ? `<textarea class="inp" rows="2" data-k="${k}" data-ty="${ty}">${esc(show(ty, vals[k]))}</textarea>` : `<input class="inp" inputmode="${ty === 't' || ty === 'e' || ty === 'le' ? 'text' : 'decimal'}" data-k="${k}" data-ty="${ty || 'n'}" value="${esc(show(ty, vals[k]))}" autocomplete="off" autocapitalize="off">`}</label>`;
      }).join('') + `<p class="hint wide">${it.fields.some(q => q[3] === 'e' || q[3] === 'le') ? 'Prefixes work: <span class="mono">4.7k</span>, <span class="mono">20m</span>, <span class="mono">10u</span>, <span class="mono">2.2M</span>. ' : ''}${o.hint || ''} Fields accept expressions such as <span class="mono">${o.expr || '2*9.81'}</span>. Leave a field empty when it is not known.</p>`;
    [$(id('tabs')), $(id('items'))].forEach(h => { const b = h.querySelector('[aria-selected=true],[aria-pressed=true]'); if (b && h.scrollWidth > h.clientWidth) h.scrollLeft = b.offsetLeft - h.offsetLeft - (h.clientWidth - b.offsetWidth) / 2; });
    solve();
  }
  function read(){
    const it = item(), v = {};
    $$(id('form') + ' [data-k]').forEach(el => { const k = el.dataset.k, q = it.fields.find(z => z[0] === k), ty = q[3];
      if (ty === 'c') v[k] = el.checked; else { const x = parse(ty, el.value); if (x !== undefined && x !== '') v[k] = x; } });
    return v;
  }
  const sumHTML = (it, a) => `<div class="ans">${it.sum.filter(([k]) => a[k] != null && !Number.isNaN(a[k])).map(s => `<div><span>${sub(s[1])}</span><b>${fmtV(a[s[0]], s).replace(/ <i>.*$/, '')}</b>${/ <i>/.test(fmtV(a[s[0]], s)) ? ` <i>${s[2]}</i>` : ''}</div>`).join('')}</div>`;
  const stepsHTML = r => r.steps.map(([t, ls]) => `<div class="st"><h4>${sub(t)}</h4>${ls.filter(Boolean).map(sub).map(l => /^<table/.test(l) ? `<div class="scroll tw">${l}</div>` : `<div class="eq">${l}</div>`).join('')}</div>`).join('');
  function solve(){
    const it = item();
    try {
      const v = read(); cur.vals[it.id] = v; EC.store.set(app, cur);
      const {r, args} = exec(it, v), bad = Object.entries(r.ans).some(([k, x]) => typeof x === 'number' && Number.isNaN(x) && it.sum.some(s => s[0] === k));
      $(id('sum')).innerHTML = sumHTML(it, r.ans) + (bad ? `<p class="hint">Some results need more inputs.</p>` : '');
      $(id('res')).innerHTML = stepsHTML(r);
      $(id('draw')).innerHTML = r.svg || (it.draw && o.draw ? o.draw(it.draw, args, r.ans) : '');
    } catch (e) {
      $(id('sum')).innerHTML = `<p class="err">${esc(e.message || e)}</p>`; $(id('res')).innerHTML = '';
      $(id('draw')).innerHTML = it.draw && o.draw && o.drawEmpty ? o.drawEmpty(it) : '';
    }
  }
  const put = (k, v) => { const el = $(id('form') + ` [data-k="${k}"]`), ty = (item().fields.find(q => q[0] === k) || [])[3]; if (el){ el.value = show(ty, v); solve(); } };
  $(id('tabs')).addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; cur.top = b.dataset.t; renderForm(); });
  $(id('items')).addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; cur.item[cur.top] = b.dataset.i; renderForm(); });
  let tm; const form = $(id('form'));
  form.addEventListener('input', e => { if (e.target.id === pre + 'ex') return; clearTimeout(tm); tm = setTimeout(solve, 120); });
  form.addEventListener('change', e => {
    if (e.target.id === pre + 'ex'){ const it = item(), k = e.target.value; if (k === '') return; let old = cur.vals[it.id]; try { old = read(); } catch (x){} cur.vals[it.id] = Object.assign({}, it.ex[k][1]); renderForm(); EC.toast('Example loaded', 'Undo', () => { if (item() !== it) return; cur.vals[it.id] = old; renderForm(); }); return; }
    solve();
  });
  const api = {show: () => renderForm(), P, title: o.title, item, put, read, exec, sumHTML, stepsHTML, solveWith: (top, i, vals) => { cur.top = top; cur.item[top] = i; cur.vals[i] = vals; renderForm(); return $(id('sum')).textContent; }};
  if (o.after) o.after(api, $(id('draw')));
  renderForm(); return api;
}
EC.sheet = sheet; EC.sheet.fmt = fmtV; EC.sheet.parse = parse; EC.sheet.showVal = show; EC.sheets = {};
})();
