/* Database, second part (no DOM): runs SQL on a real engine (SQLite compiled to WebAssembly, vendor/sqljs) with the
   rules of a server database added on top, and relational algebra: parse, evaluate, draw as a tree, algebra ⇄ SQL.
   The algebra is evaluated here on its own (sets of tuples), so its result can be checked against the SQL it gives. */
(function(root){
'use strict';
const C = root.dbcore || require('./dbcore.js');
const {DbError, tokens, isW, isO, isName, eq, has, findT, findC, typeInfo, qq} = C;
const clone = x => JSON.parse(JSON.stringify(x));

/* =====================================================================  the engine  */
const AGG = new Set(['COUNT', 'SUM', 'AVG', 'AVERAGE', 'MIN', 'MAX']);
class Engine {
  constructor(SQL){ this.SQL = SQL; this.reset(); }
  reset(){
    if (this.db) this.db.close(); this.db = new this.SQL.Database(); this.S = {tables: []}; this.views = []; this.tx = false;
    const d = this.db, dt = s => { const x = s == null ? NaN : Date.parse(String(s).replace(' ', 'T') + (/[T ]\d/.test(String(s)) ? 'Z' : 'T00:00:00Z')); return isNaN(x) ? null : new Date(x); };
    d.run('PRAGMA foreign_keys = ON');
    const f = (n, fn) => d.create_function(n, fn);
    f('year', s => { const x = dt(s); return x ? x.getUTCFullYear() : null; }); f('month', s => { const x = dt(s); return x ? x.getUTCMonth() + 1 : null; }); f('day', s => { const x = dt(s); return x ? x.getUTCDate() : null; });
    f('len', s => s == null ? null : String(s).replace(/ +$/, '').length); f('nvl', (a, b) => a == null ? b : a); f('getdate', () => new Date().toISOString().slice(0, 19).replace('T', ' '));
    f('to_date', (s, m) => { if (s == null) return null; const P = String(s).split(/[^\p{L}\d]+/u), F = String(m || 'yyyy-mm-dd').toLowerCase().split(/[^a-z\d]+/); let y, mo, da; F.forEach((k, i) => { if (/^(y|r)/.test(k)) y = P[i]; else if (k === 'mm') mo = P[i]; else if (k === 'mon' || k === 'month') mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(String(P[i]).slice(0, 3).toLowerCase()) / 3 + 1; else if (/^d/.test(k)) da = P[i]; }); if (y && y.length === 2) y = (+y > 49 ? '19' : '20') + y; return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`; });
    f('left', (s, n) => s == null ? null : String(s).slice(0, n)); f('right', (s, n) => s == null ? null : n ? String(s).slice(-n) : ''); f('ucase', s => s == null ? null : String(s).toUpperCase()); f('lcase', s => s == null ? null : String(s).toLowerCase());
    d.create_function('datediff', (u, a, b) => { const x = dt(a), y = dt(b); if (!x || !y) return null; u = String(u).toLowerCase(); return /^y/.test(u) ? y.getUTCFullYear() - x.getUTCFullYear() : /^m/.test(u) ? (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth() : Math.round((y - x) / 864e5); });
    return this;
  }
  /* rows of one SELECT, exactly as SQLite gives them */
  raw(sql, max = 20000){ const st = this.db.prepare(sql); try { const columns = st.getColumnNames(), rows = []; while (st.step()){ rows.push(st.get()); if (rows.length >= max) break; } return {columns, rows}; } finally { st.free(); } }
  table(name){ const t = findT(this.S, name); if (!t) throw new DbError(`There is no table named ${name}`); return this.raw(`SELECT * FROM ${qq(t.name)}`); }
  /* runs every statement; one result per statement, errors included */
  run(src){
    let list; try { list = C.statements(src); } catch (e) { return [{type: 'err', msg: e.message, line: e.line, sql: ''}]; }
    return list.map(st => { const base = {sql: st.text, line: st.line, s: st.s, e: st.e}; try { return Object.assign(base, this.one(st, src)); } catch (e) { return Object.assign(base, {type: 'err', msg: this.explain(e, st), line: e.line || st.line}); } });
  }
  /* finds the mistakes without running anything: [{from, to, msg, warn, fix}] */
  check(src){
    let list; const out = [], at = (l) => { const L = src.split('\n'); let s = 0; for (let i = 0; i < l - 1 && i < L.length; i++) s += L[i].length + 1; return [s, s + (L[l - 1] || '').length]; };
    try { list = C.statements(src); } catch (e) { const r = at(e.line || 1); return [{from: r[0], to: r[1], msg: e.message}]; }
    const S = clone(this.S); let changed = false;
    for (const st of list){
      const w = st.tk[0].t === 'id' ? st.tk[0].v.toUpperCase() : st.tk[0].v; let msg = '', warn = '';
      try {
        if (['CREATE', 'ALTER', 'DROP'].includes(w)){ changed = true; C.applyDDL(S, st, src); continue; }
        if (['SELECT', 'WITH', 'VALUES', '(', 'INSERT', 'UPDATE', 'DELETE'].includes(w)){ if (changed) continue; this.db.prepare('EXPLAIN ' + C.toSqlite(st.text, this.S)).free(); warn = ['SELECT', 'WITH', '('].includes(w) ? this.lint(st.text) : ['UPDATE', 'DELETE'].includes(w) && !st.tk.some(t => isW(t, 'WHERE')) ? `There is no WHERE: this ${w} changes every row.` : ''; }
        else if (st.tk[0].t === 'id' && !['PRAGMA', 'USE', 'SET', 'GRANT', 'REVOKE', 'DENY', 'PRINT', 'SPOOL', 'EXIT', 'BEGIN', 'START', 'COMMIT', 'ROLLBACK', 'DESCRIBE', 'DESC', 'EXEC', 'EXECUTE', 'SHOW', 'TRUNCATE', 'REPLACE'].includes(w)) out.push({from: st.s, to: st.tk[0].e, msg: `${st.tk[0].v} is not a SQL command`});
      } catch (e) { msg = this.explain(e, st); }
      if (msg) out.push(this.place(msg, st)); else if (warn) out.push({from: st.s, to: st.tk[0].e, msg: warn, warn: true});
    }
    return out;
  }
  /* the word that an error message is about */
  place(msg, st){
    const m = /There is no (?:table named|column) ([^\s]+?)\.?(?: in the tables of this query\.)?(?: Did you mean ([^?]+)\?|$| The)/.exec(msg) || /near "([^"]+)"/.exec(msg) || /^(\S+) is in more than one table/.exec(msg), n = m && m[1].split('.').pop().toLowerCase(), t = n && st.tk.find(k => String(k.v).toLowerCase() === n);
    return {from: t ? t.s : st.s, to: t ? t.e : st.e, msg, fix: t && m[2] ? m[2] : ''};
  }
  one(st, src){
    const w = st.tk[0].t === 'id' ? st.tk[0].v.toUpperCase() : st.tk[0].v, w2 = st.tk[1] && st.tk[1].t === 'id' ? st.tk[1].v.toUpperCase() : '';
    if (['CREATE', 'ALTER', 'DROP'].includes(w)){
      const S = clone(this.S), r = C.applyDDL(S, st, src);
      if (r) return this.ddl(r, S);
      if (/^(USER|LOGIN|ROLE|DATABASE|SCHEMA|TABLESPACE|DOMAIN|SEQUENCE)$/.test(w2)) return {type: 'skip', msg: `${w} ${w2} is skipped: there is one database here and no users.`};
      const isView = st.tk.slice(1, 4).some(t => isW(t, 'VIEW')), nm = isView && (() => { const i = st.tk.findIndex(t => isW(t, 'VIEW')); let k = i + 1; if (isW(st.tk[k], 'IF')) k += w === 'DROP' ? 2 : 3; if (isO(st.tk[k + 1], '.')) k += 2; return st.tk[k].v; })();
      let sql = C.toSqlite(st.text, this.S);
      if (isView && (/^create or replace/i.test(sql) || w === 'ALTER')){ this.db.run(`DROP VIEW IF EXISTS ${qq(nm)}`); sql = sql.replace(/^create or replace/i, 'CREATE').replace(/^alter/i, 'CREATE'); }
      if (w === 'ALTER' && !isView) throw new DbError(`ALTER ${w2} is not supported here`, st.line);
      if (w2 === 'INDEX' && w === 'DROP') sql = sql.replace(/\s+ON\s+.*$/i, '');
      if (w2 === 'PROCEDURE' || w2 === 'FUNCTION') throw new DbError(`${w} ${w2} is not supported here`, st.line);
      if (w2 === 'CLUSTERED' || w2 === 'NONCLUSTERED') sql = sql.replace(/\b(NON)?CLUSTERED\s+/i, '');
      this.db.run(sql); if (isView){ this.views = this.views.filter(v => !eq(v, nm)); if (w !== 'DROP'){ this.views.push(nm); try { this.raw(`SELECT * FROM ${qq(nm)} LIMIT 0`); } catch (e) { this.db.run(`DROP VIEW ${qq(nm)}`); this.views.pop(); throw e; } } }
      return {type: 'ok', msg: isView ? `View ${nm} ${w === 'DROP' ? 'dropped' : 'ready'}` : 'Done', ddl: true};
    }
    if (w === 'PRAGMA'){ if (/^\s*pragma\s+foreign_keys\s*=\s*(on|off|0|1)\s*$/i.test(st.text)){ this.db.run(st.text); return {type: 'skip', msg: `Foreign keys are ${/on|1/i.test(st.text.split('=')[1]) ? 'checked' : 'not checked'} from here`}; } return {type: 'skip', msg: 'PRAGMA is skipped'}; }
    if (['USE', 'SET', 'GRANT', 'REVOKE', 'DENY', 'PRINT', 'SPOOL', 'EXIT'].includes(w)) return {type: 'skip', msg: `${w} is skipped: there is one database here and no users.`};
    if (['BEGIN', 'START'].includes(w)){ if (this.tx) throw new DbError('A transaction is already open'); this.db.run('BEGIN'); this.tx = true; return {type: 'ok', msg: 'Transaction started', dml: true}; }
    if (w === 'COMMIT' || w === 'ROLLBACK'){ if (!this.tx) return {type: 'skip', msg: w === 'COMMIT' ? 'Nothing to commit: every statement is saved as it runs.' : 'No transaction is open: start one with BEGIN TRANSACTION.'}; this.db.run(w); this.tx = false; return {type: 'ok', msg: w === 'COMMIT' ? 'Committed' : 'Rolled back', dml: true}; }
    if (['DESCRIBE', 'DESC'].includes(w) || (['EXEC', 'EXECUTE'].includes(w) && /^sp_(help|columns)$/i.test(w2))){ const t = st.tk[st.tk.length - 1]; return Object.assign({type: 'rows'}, this.describe(t.v)); }
    if (w === 'SHOW' || (['EXEC', 'EXECUTE'].includes(w) && /^sp_tables$/i.test(w2))) return {type: 'rows', columns: ['Table', 'Columns', 'Rows'], rows: this.S.tables.map(t => [t.name, t.cols.length, this.raw(`SELECT COUNT(*) FROM ${qq(t.name)}`).rows[0][0]])};
    if (['SELECT', 'WITH', 'VALUES', '('].includes(w)){
      const r = this.raw(C.toSqlite(st.text, this.S)); return Object.assign({type: 'rows', warn: this.lint(st.text)}, r);
    }
    if (['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REPLACE', 'MERGE'].includes(w)){
      if (w === 'MERGE') throw new DbError('MERGE is not supported here');
      if (w === 'UPDATE' && w2 === 'TABLE') throw new DbError('Write UPDATE Student SET …: the word TABLE is not used in UPDATE');
      const s = C.toSqlite(st.text, this.S); this.db.run(s); const n = this.db.getRowsModified();
      const all = (w === 'UPDATE' || w === 'DELETE') && !st.tk.some(t => isW(t, 'WHERE'));
      return {type: 'ok', msg: `${n} row${n === 1 ? '' : 's'} ${w === 'INSERT' || w === 'REPLACE' ? 'inserted' : w === 'UPDATE' ? 'updated' : 'deleted'}`, n, dml: true, warn: all && n > 1 ? `There is no WHERE, so every row was ${w === 'UPDATE' ? 'updated' : 'deleted'}.` : ''};
    }
    throw new DbError(`"${st.tk[0].v}" is not a SQL command. A statement starts with SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER or DROP.`, st.line);
  }
  ddl(r, S){
    const db = this.db; if (r.op === 'none') return {type: 'skip', msg: 'The table is already there'};
    let note = '';
    if (r.op === 'create'){
      if (this.views.some(v => eq(v, r.table.name))) throw new DbError(`There is already a view named ${r.table.name}`);
      const miss = r.table.fks.filter(f => !findT(S, f.ref)); if (miss.length) note = `${miss.map(f => f.ref).join(', ')} does not exist yet. It works here, but SQL Server and Oracle refuse this order: create ${miss[0].ref} first.`;
      db.run(C.sqliteDDL(r.table)); for (const t of S.tables) for (const f of t.fks) if (eq(f.ref, r.table.name)) C.resolveFk(f, r.table, t);
      this.S = S; return {type: 'ok', msg: `Table ${r.table.name} created`, ddl: true, warn: note};
    }
    if (r.op === 'drop'){ db.run('PRAGMA foreign_keys = OFF'); try { r.tables.forEach(t => db.run(`DROP TABLE ${qq(t.name)}`)); } finally { db.run('PRAGMA foreign_keys = ON'); } this.S = S; return {type: 'ok', msg: `Table ${r.tables.map(t => t.name).join(', ')} dropped`, ddl: true}; }
    // ALTER: build the new table, copy the rows, swap
    if (this.tx) throw new DbError('Finish the open transaction (COMMIT or ROLLBACK) before ALTER TABLE');
    const o = r.old, t = r.table, tmp = '__new_' + t.name;
    db.run('PRAGMA foreign_keys = OFF'); db.run('PRAGMA legacy_alter_table = ON'); db.run('BEGIN');
    try {
      db.run(C.sqliteDDL(t, tmp)); const from = t.cols.map(c => ({c, o: findC(o, r.ren[c.name.toLowerCase()] || c.name)})), pairs = from.filter(x => x.o);
      const cnt = this.raw(`SELECT COUNT(*) FROM ${qq(o.name)}`).rows[0][0], nw = from.find(x => !x.o && x.c.nn && (x.c.def == null || x.c.def === '') && !x.c.ai);
      if (nw && cnt) throw new DbError(`${nw.c.name} is NOT NULL, but ${t.name} already has ${cnt} rows with no value for it. Give it a DEFAULT.`);
      if (pairs.length) db.run(`INSERT INTO ${qq(tmp)} (${pairs.map(x => qq(x.c.name)).join(', ')}) SELECT ${pairs.map(x => qq(x.o.name)).join(', ')} FROM ${qq(o.name)}`);
      db.run(`DROP TABLE ${qq(o.name)}`); db.run(`ALTER TABLE ${qq(tmp)} RENAME TO ${qq(t.name)}`);
      const renamed = !eq(o.name, t.name) || Object.keys(r.ren).length; // children keep pointing at the new names
      if (renamed) for (const x of S.tables) if (x !== t && x.fks.some(f => eq(f.ref, t.name))){ db.run(C.sqliteDDL(x, '__c')); db.run(`INSERT INTO __c SELECT * FROM ${qq(x.name)}`); db.run(`DROP TABLE ${qq(x.name)}`); db.run(`ALTER TABLE __c RENAME TO ${qq(x.name)}`); }
      const bad = this.raw(`PRAGMA foreign_key_check(${qq(t.name)})`).rows; if (bad.length) throw new DbError(this.fkText(bad[0]) + ' The rows already in the table break this foreign key, so it was not added.');
      db.run('COMMIT'); this.S = S; return {type: 'ok', msg: `Table ${t.name} changed`, ddl: true};
    } catch (e) { db.run('ROLLBACK'); throw e; } finally { db.run('PRAGMA legacy_alter_table = OFF'); db.run('PRAGMA foreign_keys = ON'); }
  }
  describe(name){ const t = findT(this.S, name); if (!t) throw new DbError(`There is no table named ${name}`); return {columns: ['Column', 'Type', 'Null', 'Key', 'Default'], rows: t.cols.map(c => { const f = t.fks.find(k => has(k.cols, c.name)); return [c.name, c.type, c.nn || has(t.pk, c.name) ? 'NO' : 'YES', [has(t.pk, c.name) ? 'PK' : '', f ? `FK → ${f.ref}` : '', t.uqs.some(u => has(u.cols, c.name)) ? 'UNIQUE' : ''].filter(Boolean).join(', '), c.def == null ? null : c.def]; })}; }
  fkText(row){ // one line of PRAGMA foreign_key_check
    const [tb, rowid, parent, id] = row, L = this.raw(`PRAGMA foreign_key_list(${qq(tb)})`).rows.filter(r => r[0] === id), cols = L.map(r => r[3]), pt = findT(this.S, parent), to = L.map((r, i) => r[4] || (pt && pt.pk[i]) || '?');
    let v = []; try { v = this.raw(`SELECT ${cols.map(qq).join(', ')} FROM ${qq(tb)} WHERE rowid = ${rowid}`).rows[0] || []; } catch (e) {}
    const nm = tb.replace(/^__new_/, ''); return `Foreign key: ${nm}.${cols.join(', ')} = ${v.map(x => typeof x === 'string' ? `'${x}'` : x).join(', ')} has no matching row in ${parent}(${to.join(', ')}).`;
  }
  explain(e, st){
    const m = String(e.message || e); if (e instanceof DbError) return m; let x;
    if (/FOREIGN KEY constraint failed/i.test(m)){
      const w = st.tk[0].v.toUpperCase(), ow = w === 'DELETE' || w === 'TRUNCATE';
      if (!this.tx) try { this.db.run('PRAGMA foreign_keys = OFF'); this.db.run('BEGIN'); this.db.run(C.toSqlite(st.text, this.S)); const r = this.raw('PRAGMA foreign_key_check').rows; if (r.length){ const t = this.fkText(r[0]); return ow ? `This row cannot be deleted: ${r[0][0]} still refers to it. Delete those rows first, or use ON DELETE CASCADE.` : t; } } catch (z) {} finally { try { this.db.run('ROLLBACK'); } catch (z) {} this.db.run('PRAGMA foreign_keys = ON'); }
      return ow ? 'This row cannot be deleted: another table refers to it.' : 'Foreign key: there is no matching row in the parent table.';
    }
    if ((x = /UNIQUE constraint failed: (.+)/i.exec(m))){ const p = x[1].split(', ').map(s => s.split('.')), t = findT(this.S, p[0][0]), c = p.map(y => y[1]); const pk = t && t.pk.length === c.length && c.every(z => has(t.pk, z)); return `${pk ? 'Primary key' : 'UNIQUE'}: ${p[0][0]} already has a row with this ${c.join(' + ')}.`; }
    if ((x = /NOT NULL constraint failed: (.+)\.(.+)/i.exec(m))) return `${x[1]}.${x[2]} cannot be NULL: give it a value.`;
    if ((x = /CHECK constraint failed: (.+)/i.exec(m))){ const k = /^__(int|num|len|date):(.*):(.*?)$/s.exec(x[1]); if (k) return k[1] === 'len' ? `The value is too long for ${k[2]} ${k[3]}.` : k[1] === 'date' ? `The value for ${k[2]} is not a date. Write it as 'YYYY-MM-DD'.` : `The value for ${k[2]} must be a number (${k[3]}).`; return `The value breaks a CHECK rule: ${x[1].replace(/^CHECK /, '')}`; }
    const near = (n, L) => { const d = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); const M = Array.from({length: a.length + 1}, (_, i) => [i]); for (let j = 1; j <= b.length; j++) M[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) M[i][j] = Math.min(M[i - 1][j] + 1, M[i][j - 1] + 1, M[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return M[a.length][b.length]; }; const s = L.map(z => [d(n, z), z]).sort((p, r) => p[0] - r[0])[0]; return s && s[0] <= Math.max(2, n.length * .35) ? ` Did you mean ${s[1]}?` : ''; };
    if ((x = /no such table: (.+)/i.exec(m))){ const n = x[1].replace(/^main\./, ''); return `There is no table named ${n}.` + (near(n, this.S.tables.map(t => t.name)) || (this.S.tables.length ? '' : ' The database is empty: run the script first.')); }
    if ((x = /no such column: "?([^"]+?)"?(?: - .*)?$/i.exec(m))){ const n = x[1].split('.').pop(); return `There is no column ${x[1]} in the tables of this query.` + near(n, [...new Set(this.S.tables.flatMap(t => t.cols.map(c => c.name)))].filter(c => !eq(c, n))); }
    if ((x = /ambiguous column name: (.+)/i.exec(m))) return `${x[1]} is in more than one table: write the table before it, like ${(this.S.tables.find(t => findC(t, x[1])) || {name: 'TABLE'}).name}.${x[1]}.`;
    if ((x = /near "(.*?)": syntax error/i.exec(m))) return `The SQL is not right near "${x[1]}".` + (C.RESERVED.has(x[1].toUpperCase()) && /^(order|user|group|table|transaction|index|key)$/i.test(x[1]) ? ` ${x[1].toUpperCase()} is a reserved word: as a name, write it as [${x[1]}].` : '');
    if (/incomplete input/i.test(m)) return 'The statement is not finished: something is missing at the end.';
    if ((x = /table (.+) has (\d+) columns but (\d+) values/i.exec(m))) return `${x[1]} has ${x[2]} columns but ${x[3]} values were given.`;
    if (/misuse of aggregate/i.test(m)) return 'An aggregate (COUNT, SUM, AVG …) cannot be in WHERE: use HAVING after GROUP BY.';
    if (/SELECTs to the left and right of (\w+)/i.test(m)) return 'The two SELECTs must return the same number of columns (they are not union compatible).';
    if (/sub-select returns (\d+) columns/i.test(m)) return 'The nested query must return one column here.';
    return m[0].toUpperCase() + m.slice(1);
  }
  /* things SQLite accepts and a server refuses */
  lint(sql){
    let q; try { q = new SelP(tokens(sql)).query(); } catch (e) { return ''; } const s = q.op ? null : q; if (!s) return '';
    const agg = e => e && (e.k === 'fn' && AGG.has(e.n) || Object.values(e).some(v => v && typeof v === 'object' && (Array.isArray(v) ? v.some(agg) : v.k && agg(v))));
    const any = s.items.some(i => agg(i.e)); if (!s.group.length && !any) return '';
    const bad = s.items.filter(i => i.star || (i.e.k === 'id' && !s.group.some(g => g.k === 'id' && eq(g.n, i.e.n)))); if (!bad.length) return '';
    return `${bad.map(b => b.star ? '*' : b.e.n).join(', ')} is in SELECT but not in GROUP BY. SQL Server and Oracle refuse this, because one group can have several values.`;
  }
}

/* =====================================================================  conditions and expressions (shared)  */
class ExpP {
  constructor(T, fns){ this.T = T; this.i = 0; this.fns = fns; }
  get t(){ return this.T[this.i]; }
  err(m){ const x = this.t || this.T[this.T.length - 1]; throw new DbError(m, x ? x.line : 1); }
  w(...x){ if (isW(this.t, ...x)){ this.i++; return true; } return false; }
  o(...v){ if (this.t && this.t.t === 'op' && v.includes(this.t.v)) return this.T[this.i++].v; return false; }
  need(v){ if (!this.o(v)) this.err(`Expected "${v}"${this.t ? ` before "${this.t.v}"` : ' at the end'}`); }
  cond(){ let a = this.conj(); while (this.w('OR') || this.o('∨')) a = {k: 'or', l: a, r: this.conj()}; return a; }
  conj(){ let a = this.neg(); while (this.w('AND') || this.o('∧')) a = {k: 'and', l: a, r: this.neg()}; return a; }
  neg(){ if (this.w('NOT') || this.o('¬')) return {k: 'not', a: this.neg()}; return this.pred(); }
  pred(){
    if (isW(this.t, 'EXISTS')) this.err('EXISTS cannot be written in this algebra: use a join instead');
    const l = this.sum(), c = this.o('=', '==', '<>', '!=', '≠', '<', '>', '<=', '>=', '≤', '≥');
    if (c){ if (isW(this.t, 'ALL', 'ANY', 'SOME') || (isO(this.t, '(') && isW(this.T[this.i + 1], 'SELECT'))) this.err('A comparison with a nested query cannot be written in this algebra: use a join, or MAX / MIN with ℱ'); return {k: 'cmp', o: ({'==': '=', '!=': '<>', '≠': '<>', '≤': '<=', '≥': '>='})[c] || c, l, r: this.sum()}; }
    if (this.w('IS')){ const n = this.w('NOT'); if (!this.w('NULL')) this.err('Expected NULL after IS'); return {k: 'null', e: l, not: n}; }
    const n = isW(this.t, 'NOT') && isW(this.T[this.i + 1], 'IN', 'LIKE', 'BETWEEN') ? (this.i++, true) : false;
    if (this.w('LIKE')) return {k: 'like', l, r: this.sum(), not: n};
    if (this.w('BETWEEN')){ const a = this.sum(); if (!this.w('AND')) this.err('Expected AND in BETWEEN'); const b = this.sum(), x = {k: 'and', l: {k: 'cmp', o: '>=', l, r: a}, r: {k: 'cmp', o: '<=', l, r: b}}; return n ? {k: 'not', a: x} : x; }
    if (this.w('IN')){ this.need('('); if (isW(this.t, 'SELECT')){ if (!this.query) this.err('A nested query is not allowed here'); const q = this.query(); this.need(')'); return {k: 'inq', e: l, q, not: n}; } let x = null; do { const y = {k: 'cmp', o: '=', l, r: this.sum()}; x = x ? {k: 'or', l: x, r: y} : y; } while (this.o(',')); this.need(')'); return n ? {k: 'not', a: x} : x; }
    return l;
  }
  sum(){ let a = this.mul(); for (let c; (c = this.o('+', '-', '−', '||'));) a = {k: 'bin', o: c === '−' ? '-' : c, l: a, r: this.mul()}; return a; }
  mul(){ let a = this.un(); for (;;){ if (this.fns ? false : isO(this.t, '*') && !(this.T[this.i + 1] && (this.T[this.i + 1].t === 'num' || isName(this.T[this.i + 1])) ) ) break; const c = this.o('*', '/', '%'); if (!c) break; a = {k: 'bin', o: c, l: a, r: this.un()}; } return a; }
  un(){ if (this.o('-', '−')) return {k: 'bin', o: '-', l: {k: 'num', v: 0}, r: this.un()}; return this.prim(); }
  prim(){
    const t = this.t; if (!t) this.err('Something is missing at the end');
    if (t.t === 'num'){ this.i++; return {k: 'num', v: +t.v}; } if (t.t === 'str'){ this.i++; return {k: 'str', v: t.v}; }
    if (this.o('(')){ if (isW(this.t, 'SELECT')) this.err('A nested query cannot be used here'); const e = this.cond(); this.need(')'); return Object.assign({par: true}, e); }
    if (isW(t, 'NULL')){ this.i++; return {k: 'nul'}; } if (isW(t, 'CASE')) this.err('CASE has no form in relational algebra');
    if (isName(t)){
      this.i++; if (this.fns && isO(this.t, '(')){ this.i++; const n = t.v.toUpperCase(), a = []; let star = false, dis = false; if (this.o('*')) star = true; else if (!isO(this.t, ')')){ dis = this.w('DISTINCT'); do a.push(this.sum()); while (this.o(',')); } this.need(')'); return {k: 'fn', n, a, star, dis}; }
      if (isO(this.t, '.') && isName(this.T[this.i + 1])){ this.i += 2; return {k: 'id', q: t.v, n: this.T[this.i - 1].v}; }
      return {k: 'id', q: null, n: t.v};
    }
    this.err(`"${t.v}" was not expected here`);
  }
}

/* =====================================================================  relational algebra: text → tree
   {op:'rel'|'sel'|'proj'|'ren'|'agg'|'join'|'union'|'inter'|'diff'|'div', …} */
const SYM = {'⋈': 'theta', '⨝': 'theta', '⟕': 'left', '⟖': 'right', '⟗': 'full', '⋉': 'semi', '⋊': 'rsemi', '▷': 'anti', '×': 'x', '∪': 'union', '∩': 'inter', '−': 'diff', '–': 'diff', '÷': 'div'};
const WORDS = {SIGMA: 'σ', SELECT: 'σ', PI: 'π', PROJECT: 'π', RHO: 'ρ', RENAME: 'ρ', AGG: 'ℱ', GAMMA: 'ℱ'};
const BIN = {JOIN: '⋈', NJOIN: '*', LEFTJOIN: '⟕', RIGHTJOIN: '⟖', FULLJOIN: '⟗', SEMIJOIN: '⋉', ANTIJOIN: '▷', X: '×', TIMES: '×', CROSS: '×', UNION: '∪', U: '∪', INTERSECT: '∩', INTERSECTION: '∩', MINUS: '−', EXCEPT: '−', DIVIDE: '÷'};
function algTokens(src){
  const S = src.replace(/<-|:=|⟵|⇐/g, '← ').replace(/Π|∏|𝜋/g, 'π').replace(/𝜎|Σ/g, 'σ').replace(/𝜌/g, 'ρ').replace(/[ƑγΓ𝓕]/gu, 'ℱ').replace(/_\{/g, ' {').replace(/<>/g, '≠').replace(/->/g, '→');
  // [ ] and { } hold subscripts here, so they must not be read as quoted names; symbols are split off letters
  const T = tokens(S.replace(/[σπρℱ]/g, c => ` ${{σ: '\u0001', π: '\u0002', ρ: '\u0003', ℱ: '\u0004'}[c]} `).replace(/\[/g, '{').replace(/\]/g, '}'));
  T.forEach(t => { if (t.t === 'op' && '\u0001\u0002\u0003\u0004'.includes(t.v)) t.v = 'σπρℱ'['\u0001\u0002\u0003\u0004'.indexOf(t.v)]; }); return T;
}
class AlgP extends ExpP {
  constructor(T){ super(T, false); }
  program(){
    const out = []; if (!this.T.length) throw new DbError('Write an expression, like π Fname, Lname (σ Dno = 5 (EMPLOYEE))', 1);
    while (this.t){
      if (this.o(';')) continue; let name = null, attrs = null; const at = this.i;
      if (isName(this.t)){ const n = this.T[this.i++].v; if (isO(this.t, '(')){ const s = this.i; try { this.i++; attrs = this.names(); this.need(')'); } catch (e) { attrs = null; this.i = s; } } if (this.o('←')) name = n; else { this.i = at; attrs = null; } }
      const e = this.expr(); out.push({name, e: attrs ? {op: 'ren', name: null, attrs, a: e} : e});
      if (this.t && !isO(this.t, ';') && !this.t.nl) this.err(`"${this.t.v}" was not expected here`);
    }
    return out;
  }
  names(){ const r = []; do { if (!isName(this.t)) this.err('Expected an attribute name'); r.push(this.T[this.i++].v); } while (this.o(',')); return r; }
  binop(){
    const t = this.t; if (!t) return null; if (t.t === 'op'){ if (t.v === '*') return '*'; if (t.v === '-' || t.v === '–') return '−'; if (t.v === '/') return '÷'; return SYM[t.v] ? t.v : null; }
    if (t.t === 'id' && BIN[t.v.toUpperCase()]){ const n = this.T[this.i + 1]; if (t.nl && n && (isO(n, '←') || isO(n, '('))) return null; if (!n) return null; return BIN[t.v.toUpperCase()]; } return null;
  }
  expr(){ let a = this.inter(); for (let b; (b = this.binop()) && (b === '∪' || b === '−');){ this.i++; a = {op: SYM[b], a, b: this.inter()}; } return a; }
  inter(){ let a = this.prod(); while (this.binop() === '∩'){ this.i++; a = {op: 'inter', a, b: this.prod()}; } return a; }
  prod(){
    let a = this.unary();
    for (let b; (b = this.binop()) && !'∪−∩'.includes(b);){
      this.i++; if (b === '÷'){ a = {op: 'div', a, b: this.unary()}; continue; } if (b === '*'){ let c0 = null; if (isO(this.t, '{')) c0 = this.sub(); a = {op: 'join', kind: c0 ? 'theta' : 'nat', c: c0, a, b: this.unary()}; continue; }
      const kind = SYM[b]; let c = null;
      if (kind !== 'x'){ if (isO(this.t, '{')) c = this.sub(); else { const at = this.i; try { const e = this.cond(); if (['cmp', 'and', 'or', 'not', 'like', 'null'].includes(e.k) && this.t && (isName(this.t) || isO(this.t, '(') || 'σπρℱ'.includes(this.t.v))) c = e; else this.i = at; } catch (e) { this.i = at; } } }
      const r = this.unary(); a = kind === 'rsemi' ? {op: 'join', kind: 'semi', c, a: r, b: a} : {op: 'join', kind: kind === 'theta' && !c ? 'nat' : kind, c, a, b: r};
    }
    return a;
  }
  sub(){ this.need('{'); const c = this.cond(); this.need('}'); return c; }
  operand(what){ if (!this.t || !(isName(this.t) || isO(this.t, '(') || 'σπρℱ'.includes(this.t.v))) this.err(`${what} needs a relation after it, in brackets: ${what} … (EMPLOYEE)`); return this.unary(); }
  agglist(brace){
    const f = []; do {
      if (!this.t || this.t.t !== 'id' || !AGG.has(this.t.v.toUpperCase())) this.err('Expected COUNT, SUM, AVERAGE, MIN or MAX after ℱ'); const fn = this.T[this.i++].v.toUpperCase(); let e = null;
      if (this.o('*')) e = '*'; else if (isO(this.t, '(') && (isO(this.T[this.i + 1], '*') || isName(this.T[this.i + 1]))){ let d = 0, j = this.i; for (; j < this.T.length; j++){ if (isO(this.T[j], '(')) d++; if (isO(this.T[j], ')') && --d === 0) break; } const nx = this.T[j + 1]; if (brace || isO(nx, '(') || isO(nx, ',') || isO(nx, '→') || isW(nx, 'AS') || (nx && isName(nx) && !nx.nl && !BIN[nx.v.toUpperCase()])){ this.i++; e = this.o('*') ? '*' : this.sum(); this.need(')'); } }
      if (!e){ if (!isName(this.t)) this.err(`Expected an attribute after ${fn}`); e = this.prim(); }
      let as = null; if (this.o('→') || this.w('AS')) as = this.names1(); f.push({fn, e: e === '*' ? null : e, as});
    } while (this.o(',')); return f;
  }
  names1(){ if (!isName(this.t)) this.err('Expected a name'); return this.T[this.i++].v; }
  items(){ const l = []; do { const e = this.sum(); let as = null; if (this.o('→') || this.w('AS')) as = this.names1(); l.push(as ? {e, as} : {e}); } while (this.o(',')); return l; }
  unary(){
    const t = this.t; if (!t) this.err('Something is missing at the end');
    let v = t.t === 'op' ? t.v : t.t === 'id' && WORDS[t.v.toUpperCase()] && !isO(this.T[this.i + 1], ')') && !(this.binAt(this.i + 1)) ? WORDS[t.v.toUpperCase()] : null;
    // grouping attributes before ℱ
    { let j = this.i; const br = isO(this.T[j], '(') || isO(this.T[j], '{'); if (br) j++; if (isName(this.T[j])){ const s = j; for (;;){ if (!isName(this.T[j])) break; j++; if (isO(this.T[j], '.')) j += 2; if (isO(this.T[j], ',')) j++; else break; } if (br && (isO(this.T[j], ')') || isO(this.T[j], '}'))) j++; else if (br) j = -1; const w = this.T[j]; if (w && (isO(w, 'ℱ') || isW(w, 'AGG', 'GAMMA'))){ this.i = s; const g = []; do g.push(this.prim()); while (this.o(',')); if (br) this.i++; this.i++; return this.agg(g); } } }
    if (v === 'σ'){ this.i++; const c = isO(this.t, '{') ? this.sub() : this.cond(); return {op: 'sel', c, a: this.operand('σ')}; }
    if (v === 'π'){ this.i++; let l; if (this.o('{')){ l = this.items(); this.need('}'); } else l = this.items(); if (this.t && this.t.t === 'op' && '= < > <= >= <> != ≠ ≤ ≥'.split(' ').includes(this.t.v)) this.err('π needs attribute names. To pick rows with a condition use σ'); return {op: 'proj', l, a: this.operand('π')}; }
    if (v === 'ℱ'){ this.i++; return this.agg([]); }
    if (v === 'ρ'){
      this.i++; const br = this.o('{'); let name = null, attrs = null, pairs = null;
      if (isName(this.t) && (isO(this.T[this.i + 1], '→') || isO(this.T[this.i + 1], '←') || isO(this.T[this.i + 1], '/'))){ pairs = []; do { const a = this.names1(), o = this.o('→', '←', '/'), b = this.names1(); pairs.push(o === '→' ? [a, b] : [b, a]); } while (this.o(',')); }
      else { if (isName(this.t)) name = this.names1(); if (isO(this.t, '(')){ const at = this.i; let ok = false; try { this.i++; const l = this.names(); this.need(')'); ok = br ? isO(this.t, '}') : this.t && !this.t.nl && (isO(this.t, '(') || isName(this.t) || 'σπρℱ'.includes(this.t.v)) && !this.binop(); if (ok) attrs = l; } catch (e) {} if (!ok) this.i = at; } }
      if (br) this.need('}'); if (!name && !attrs && !pairs) this.err('Write the new name after ρ, like ρ S (R) or ρ S(A, B) (R)'); return {op: 'ren', name, attrs, pairs, a: this.operand('ρ')};
    }
    if (this.o('(')){ const e = this.expr(); this.need(')'); return e; }
    if (isName(t)){ this.i++; return {op: 'rel', name: t.v}; }
    this.err(`"${t.v}" was not expected here`);
  }
  binAt(i){ const k = this.i; this.i = i; const b = this.binop(); this.i = k; return b; }
  agg(g){ let f; if (this.o('{')){ f = this.agglist(true); this.need('}'); } else f = this.agglist(false); return {op: 'agg', g, f, a: this.operand('ℱ')}; }
}
const parseAlg = src => new AlgP(algTokens(src)).program();

/* =====================================================================  text of conditions and trees  */
const par = (s, y) => y ? `(${s})` : s;
function expText(e, o = {}){ // o.sql: SQL spelling; o.ref(id, side) gives the column text
  const X = x => expText(x, o);
  switch (e.k){
    case 'id': return o.ref ? o.ref(e) : (e.q ? e.q + '.' : '') + e.n; case 'num': return String(e.v); case 'str': return `'${e.v.replace(/'/g, "''")}'`; case 'nul': return 'NULL';
    case 'bin': return `${X(e.l)} ${e.o} ${par(X(e.r), e.r.k === 'bin' && e.o !== '+')}`; case 'fn': return `${e.n}(${e.star ? '*' : (e.dis ? 'DISTINCT ' : '') + e.a.map(X).join(', ')})`;
    case 'cmp': return e.same && o.ref ? `${o.ref(Object.assign({side: 0}, e.l))} ${e.o} ${o.ref(Object.assign({side: 1}, e.r))}` : `${X(e.l)} ${o.sql ? e.o : ({'<>': '≠', '<=': '≤', '>=': '≥'})[e.o] || e.o} ${X(e.r)}`;
    case 'and': return `${par(X(e.l), e.l.k === 'or')} AND ${par(X(e.r), e.r.k === 'or')}`; case 'or': return `${X(e.l)} OR ${X(e.r)}`; case 'not': return `NOT (${X(e.a)})`;
    case 'null': return `${X(e.e)} IS ${e.not ? 'NOT ' : ''}NULL`; case 'like': return `${X(e.l)} ${e.not ? 'NOT ' : ''}LIKE ${X(e.r)}`; default: return '?';
  }
}
const JS = {theta: '⋈', nat: '*', left: '⟕', right: '⟖', full: '⟗', semi: '⋉', anti: '▷', x: '×'}, SS = {union: '∪', inter: '∩', diff: '−', div: '÷'};
const itemsText = l => l.map(i => expText(i.e) + (i.as ? ' → ' + i.as : '')).join(', '), aggText = f => f.map(x => `${x.fn}(${x.e ? expText(x.e) : '*'})${x.as ? ' → ' + x.as : ''}`).join(', ');
/* {s: symbol, b: subscript, l: subscript on the left} */
const label = n => n.op === 'rel' ? {s: n.name} : n.op === 'sel' ? {s: 'σ', b: expText(n.c)} : n.op === 'proj' ? {s: 'π', b: itemsText(n.l)} : n.op === 'ren' ? {s: 'ρ', b: n.pairs ? n.pairs.map(p => p.join(' → ')).join(', ') : (n.name || '') + (n.attrs ? `(${n.attrs.join(', ')})` : '')} : n.op === 'agg' ? {s: 'ℱ', b: aggText(n.f), l: n.g.map(g => expText(g)).join(', ')} : n.op === 'join' ? {s: JS[n.kind], b: n.c ? expText(n.c) : ''} : {s: SS[n.op]};
function algText(n){
  const L = label(n), sub = L.b ? `[${L.b}]` : ''; if (n.op === 'rel') return n.name; if (!n.b) return `${L.l ? L.l + ' ' : ''}${L.s}${sub}(${algText(n.a)})`;
  const w = x => x.b ? `(${algText(x)})` : algText(x); return `${w(n.a)} ${L.s}${sub} ${w(n.b)}`;
}

/* =====================================================================  evaluation (sets of tuples)  */
const look = (A, e, side) => {
  if (e.k !== 'id') return -1; const m = []; A.forEach((a, i) => { if (eq(a.n, e.n) && (!e.q || (a.q && eq(a.q, e.q)) || (a.qs || []).some(z => eq(z, e.q))) && (side == null || a.side === side)) m.push(i); });
  if (m.length === 1) return m[0]; const nm = (e.q ? e.q + '.' : '') + e.n;
  if (!m.length) throw new DbError(`There is no attribute ${nm} here. The relation has: ${A.map(a => a.n).join(', ')}`); throw new DbError(`${nm} is in both relations: write ${A[m[0]].q || 'R'}.${e.n} or ${A[m[1]].q || 'S'}.${e.n}, or rename one with ρ`);
};
const num = v => typeof v === 'string' && v.trim() !== '' && !isNaN(v) ? +v : v;
function cmp(a, b){ if (a == null || b == null) return null; if (typeof a !== typeof b){ const x = num(a), y = num(b); if (typeof x === 'number' && typeof y === 'number') return x - y; a = String(a); b = String(b); } return a < b ? -1 : a > b ? 1 : 0; }
function compile(e, A){ // three-valued: true, false, null
  const c = x => compile(x, A);
  switch (e.k){
    case 'id': { const i = look(A, e, e.side); return r => r[i]; } case 'num': case 'str': return () => e.v; case 'nul': return () => null;
    case 'bin': { const l = c(e.l), r = c(e.r); return t => { let a = l(t), b = r(t); if (a == null || b == null) return null; if (e.o === '||') return String(a) + b; a = num(a); b = num(b); if (e.o === '+' && (typeof a === 'string' || typeof b === 'string')) return String(a) + b; if (e.o === '/') return b === 0 ? null : Number.isInteger(a) && Number.isInteger(b) ? Math.trunc(a / b) : a / b; if (e.o === '%') return b === 0 ? null : a % b; return e.o === '+' ? a + b : e.o === '-' ? a - b : a * b; }; }
    case 'cmp': { const l = c(e.same ? Object.assign({side: 0}, e.l) : e.l), r = c(e.same ? Object.assign({side: 1}, e.r) : e.r); return t => { const d = cmp(l(t), r(t)); if (d == null) return null; return e.o === '=' ? d === 0 : e.o === '<>' ? d !== 0 : e.o === '<' ? d < 0 : e.o === '>' ? d > 0 : e.o === '<=' ? d <= 0 : d >= 0; }; }
    case 'and': { const l = c(e.l), r = c(e.r); return t => { const a = l(t), b = r(t); return a === false || b === false ? false : a == null || b == null ? null : true; }; }
    case 'or': { const l = c(e.l), r = c(e.r); return t => { const a = l(t), b = r(t); return a === true || b === true ? true : a == null || b == null ? null : false; }; }
    case 'not': { const a = c(e.a); return t => { const v = a(t); return v == null ? null : !v; }; } case 'null': { const a = c(e.e); return t => (a(t) == null) !== !!e.not; }
    case 'like': { const l = c(e.l), r = c(e.r); return t => { const a = l(t), b = r(t); if (a == null || b == null) return null; const m = new RegExp('^' + String(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '[\\s\\S]*').replace(/_/g, '[\\s\\S]') + '$', 'i').test(String(a)); return m !== !!e.not; }; }
    default: throw new DbError('This condition cannot be used in relational algebra');
  }
}
const key = r => r.map(v => v == null ? '\u0000' : typeof v === 'number' ? 'n' + v : 's' + v).join('\u0001');
const uniq = rows => { const s = new Set(); return rows.filter(r => { const k = key(r); return !s.has(k) && s.add(k); }); };
const isBool = e => ['cmp', 'and', 'or', 'not', 'null', 'like'].includes(e.k);
/* marks A = A in a join condition as left.A = right.A */
function markSame(c, L, R){ if (!c) return; if (c.k === 'cmp' && c.l.k === 'id' && c.r.k === 'id' && !c.l.q && !c.r.q && eq(c.l.n, c.r.n) && L.some(a => eq(a.n, c.l.n)) && R.some(a => eq(a.n, c.r.n))) c.same = true; ['l', 'r', 'a'].forEach(k => { if (c[k] && isBool(c)) markSame(c[k], L, R); }); }
const aggName = f => f.as || `${f.fn}_${f.e ? (f.e.k === 'id' ? f.e.n : 'value') : 'ALL'}`;
/* get(name) → {attrs:[{q,n}], rows}; every node of the tree gets .out */
function evalAlg(n, get){
  const ev = x => evalAlg(x, get); let out;
  switch (n.op){
    case 'rel': { const r = get(n.name); if (!r) throw new DbError(`There is no relation named ${n.name}`); out = {attrs: r.attrs.map(a => ({q: a.q, n: a.n})), rows: uniq(r.rows)}; break; }
    case 'sel': { const a = ev(n.a); if (!isBool(n.c)) throw new DbError('σ needs a condition, like σ Salary > 30000 (EMPLOYEE). To pick columns use π'); const f = compile(n.c, a.attrs); out = {attrs: a.attrs, rows: a.rows.filter(r => f(r) === true)}; break; }
    case 'proj': { const a = ev(n.a); if (n.l.some(i => isBool(i.e))) throw new DbError('π needs attribute names. To pick rows with a condition use σ'); const f = n.l.map(i => compile(i.e, a.attrs)); out = {attrs: n.l.map(i => i.e.k === 'id' ? {q: a.attrs[look(a.attrs, i.e)].q, n: i.as || a.attrs[look(a.attrs, i.e)].n} : {q: null, n: i.as || expText(i.e)}), rows: uniq(a.rows.map(r => f.map(g => g(r))))}; break; }
    case 'ren': { const a = ev(n.a); if (n.attrs && n.attrs.length !== a.attrs.length) throw new DbError(`ρ gives ${n.attrs.length} names but the relation has ${a.attrs.length} attributes (${a.attrs.map(x => x.n).join(', ')})`); const p = (n.pairs || []).map(([x, y]) => [look(a.attrs, {k: 'id', n: x}), y]); out = {attrs: a.attrs.map((x, i) => ({q: n.name || x.q, n: n.attrs ? n.attrs[i] : (p.find(z => z[0] === i) || [0, x.n])[1]})), rows: a.rows}; break; }
    case 'agg': { const a = ev(n.a), g = n.g.map(e => look(a.attrs, e)), f = n.f.map(x => x.e ? compile(x.e, a.attrs) : () => 1), G = new Map(); if (!g.length) G.set('', []); a.rows.forEach(r => { const k = key(g.map(i => r[i])); if (!G.has(k)) G.set(k, []); G.get(k).push(r); });
      out = {attrs: g.map(i => a.attrs[i]).concat(n.f.map(x => ({q: null, n: aggName(x)}))), rows: [...G.values()].map(R => g.map(i => R[0][i]).concat(n.f.map((x, j) => { const v = R.map(f[j]).filter(z => z != null); if (x.fn === 'COUNT') return v.length; if (!v.length) return null; const s = v.reduce((p, z) => p + (+z || 0), 0); return x.fn === 'SUM' ? s : /^AV/.test(x.fn) ? s / v.length : v.reduce((p, z) => (cmp(z, p) < 0) === (x.fn === 'MIN') ? z : p); })))}; break; }
    case 'union': case 'inter': case 'diff': { const a = ev(n.a), b = ev(n.b); if (a.attrs.length !== b.attrs.length) throw new DbError(`${SS[n.op]} needs two relations with the same number of attributes (union compatible): the left has ${a.attrs.length} (${a.attrs.map(x => x.n).join(', ')}) and the right has ${b.attrs.length} (${b.attrs.map(x => x.n).join(', ')})`); const B = new Set(b.rows.map(key)); out = {attrs: a.attrs, rows: n.op === 'union' ? uniq(a.rows.concat(b.rows)) : a.rows.filter(r => B.has(key(r)) === (n.op === 'inter'))}; break; }
    case 'div': { const a = ev(n.a), b = ev(n.b), ix = b.attrs.map(x => { try { return look(a.attrs, {k: 'id', n: x.n}); } catch (e) { throw new DbError(`÷ : the attribute ${x.n} of the right relation is not in the left one (${a.attrs.map(z => z.n).join(', ')})`); } }), y = a.attrs.map((_, i) => i).filter(i => !ix.includes(i)); if (!y.length) throw new DbError('÷ : the left relation needs more attributes than the right one'); const A = new Set(a.rows.map(r => key(y.map(i => r[i]).concat(ix.map(i => r[i]))))); out = {attrs: y.map(i => a.attrs[i]), rows: uniq(a.rows.map(r => y.map(i => r[i]))).filter(t => b.rows.every(s => A.has(key(t.concat(s)))))}; break; }
    case 'join': {
      const a = ev(n.a), b = ev(n.b), k = n.kind, all = a.attrs.map(x => Object.assign({}, x, {side: 0})).concat(b.attrs.map(x => Object.assign({}, x, {side: 1}))); let on, drop = [], com = [];
      if (a.rows.length * b.rows.length > 4e6) throw new DbError('This product is too large to show'); if (n.c){ if (!isBool(n.c)) throw new DbError('The join condition must compare two attributes'); markSame(n.c, a.attrs, b.attrs); on = compile(n.c, all); }
      else if (k !== 'x'){ a.attrs.forEach((x, i) => { const j = b.attrs.findIndex(y => eq(y.n, x.n)); if (j >= 0) com.push([i, j]); }); drop = com.map(p => p[1]); n.common = com.map(p => a.attrs[p[0]].n); if (!com.length) n.warn = `No attribute has the same name in both, so this ${JS[k]} is the same as ×`; on = t => com.every(([i, j]) => cmp(t[i], t[a.attrs.length + j]) === 0); } else on = () => true;
      const rows = [], mb = new Set(), nb = b.attrs.length, na = a.attrs.length, keep = r => drop.length ? r.filter((_, i) => i < na || !drop.includes(i - na)) : r;
      if (k === 'semi' || k === 'anti'){ out = {attrs: a.attrs, rows: a.rows.filter(r => b.rows.some(s => on(r.concat(s)) === true) === (k === 'semi'))}; break; }
      for (const r of a.rows){ let hit = false; b.rows.forEach((s, j) => { const t = r.concat(s); if (on(t) === true){ hit = true; mb.add(j); rows.push(keep(t)); } }); if (!hit && (k === 'left' || k === 'full')) rows.push(keep(r.concat(Array(nb).fill(null)))); }
      if (k === 'right' || k === 'full') b.rows.forEach((s, j) => { if (!mb.has(j)){ const t = Array(na).fill(null).concat(s); com.forEach(([i, z]) => { t[i] = s[z]; }); rows.push(keep(t)); } });
      out = {attrs: keep(a.attrs.map((x, i) => { const p = com.find(z => z[0] === i); return p ? {q: x.q, n: x.n, qs: [b.attrs[p[1]].q]} : x; }).concat(b.attrs)), rows: uniq(rows)}; break; }
    default: throw new DbError('Unknown operation');
  }
  n.out = out; return out;
}
/* runs a whole program on the engine's tables */
function runAlg(prog, eng){
  const env = {}, get = name => { const e = env[name.toLowerCase()]; if (e) return e; const t = findT(eng.S, name); if (t){ const r = eng.table(t.name); return {attrs: r.columns.map(n => ({q: t.name, n})), rows: r.rows}; } const v = eng.views.find(z => eq(z, name)); if (v){ const r = eng.raw(`SELECT * FROM ${qq(v)}`); return {attrs: r.columns.map(n => ({q: v, n})), rows: r.rows}; } return null; };
  let last; for (const s of prog){ last = evalAlg(s.e, get); if (s.name) env[s.name.toLowerCase()] = {attrs: last.attrs.map(a => ({q: s.name, n: a.n})), rows: last.rows}; } return last;
}

/* =====================================================================  algebra → SQL
   block: {cols:[{q,n,ref}], from, names, where, having, group, distinct, full} or {set, cols}. Trees must be evaluated first (types). */
function algToSQL(prog, S, dialect = 'mssql'){
  const Q = s => C.q(s, dialect), withs = []; let nT = 0; const env = {};
  const list = b => { const cnt = {}; return b.cols.map(c => { let n = c.n; const k = n.toLowerCase(); cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > 1) n = c.q && !b.cols.some(z => eq(z.n, c.q + '_' + c.n)) ? `${c.q}_${c.n}` : `${n}_${cnt[k]}`; c.name = n; return c; }); };
  const short = (b, ref) => { if (!b.scope || !/^[^().' ]+\.[^().' ]+$|^\S+\.\S+$/.test(ref) || /[('"]/.test(ref)) return ref; const i = ref.lastIndexOf('.'), c = ref.slice(i + 1); return b.scope.filter(x => eq(x, c)).length === 1 ? c : ref; };
  const render = b => {
    if (b.set) return b.set; const cs = list(b), all = b.full && !b.group && cs.every(c => eq(c.name, c.n));
    const sel = all ? '*' : cs.map(c => { const r = short(b, c.ref); return r + (eq(r.replace(/^.*\./, '').replace(/^[["`]|[\]"`]$/g, ''), c.name) ? '' : ' AS ' + Q(c.name)); }).join(', ');
    return `SELECT ${b.distinct && !b.group ? 'DISTINCT ' : ''}${sel}\nFROM ${b.from}${b.where.length ? '\nWHERE ' + b.where.map(w => par(w.t, w.or && b.where.length > 1)).join(' AND ') : ''}${b.group && b.group.length ? '\nGROUP BY ' + b.group.join(', ') : ''}${b.having && b.having.length ? '\nHAVING ' + b.having.join(' AND ') : ''}`;
  };
  const ind = s => s.replace(/\n/g, '\n  ');
  const wrap = b => { const T = 'T' + (++nT), txt = render(b), cs = list(b); return {from: `(\n  ${ind(txt)}\n) AS ${T}`, names: [T], where: [], full: true, scope: cs.map(c => c.name), cols: cs.map(c => ({q: c.q, qs: c.qs, n: c.n, ref: `${T}.${Q(c.name)}`}))}; };
  const ref = (cols, b) => e => { const c = cols[look(cols, e, e.side)]; return b ? short(b, c.ref) : c.ref; };
  const cond = (c, cols, b) => ({t: expText(c, {sql: true, ref: ref(cols, b)}), or: c.k === 'or'});
  const flat = b => b.set || b.group ? wrap(b) : b;
  const clash = (A, B) => A.names.some(x => B.names.some(y => eq(x, y)));
  const alias = b => { if (b.base && !b.where.length){ const T = b.base[0].toUpperCase() + (++nT); return {from: `${Q(b.base)} AS ${T}`, names: [T], where: [], full: b.full, distinct: b.distinct, scope: b.scope, cols: b.cols.map(c => Object.assign({}, c, {ref: T + '.' + c.ref.slice(c.ref.lastIndexOf('.') + 1)}))}; } return wrap(b); };
  const gen = n => {
    switch (n.op){
      case 'rel': { const e = env[n.name.toLowerCase()]; const t = e ? null : findT(S, n.name), nm = e ? e.name : t ? t.name : n.name, cols = e ? e.cols : t ? t.cols.map(c => c.name) : n.out.attrs.map(a => a.n); return {from: Q(nm), base: nm, pk: t ? t.pk : null, names: [nm], where: [], full: true, scope: cols.slice(), cols: cols.map((c, i) => ({q: nm, n: e ? e.show[i] : c, ref: `${Q(nm)}.${Q(c)}`}))}; }
      case 'sel': { let b = gen(n.a); if (b.group){ b.having = (b.having || []).concat(expText(n.c, {sql: true, ref: ref(b.cols)})); return b; } b = flat(b); b.where = b.where.concat(cond(n.c, b.cols, b)); return b; }
      case 'proj': { let b = gen(n.a); if (b.set) b = wrap(b); const cols = n.l.map(i => i.e.k === 'id' ? (c => ({q: c.q, qs: c.qs, n: i.as || c.n, ref: c.ref}))(b.cols[look(b.cols, i.e)]) : {q: null, n: i.as || expText(i.e), ref: expText(i.e, {sql: true, ref: ref(b.cols)})}); const key = b.base && b.pk && b.pk.length && b.pk.every(p => cols.some(c => c.ref === `${Q(b.base)}.${Q(p)}`)); if (b.group){ const same = b.group.every(g => cols.some(c => c.ref === g || short(b, c.ref) === g)); if (!same){ b = wrap(b); return gen0proj(b, n); } return Object.assign(b, {cols}); } return Object.assign(b, {cols, full: false, distinct: b.distinct || !key}); }
      case 'ren': { let b = gen(n.a); const nn = (c, i) => n.attrs ? n.attrs[i] : ((n.pairs || []).find(p => eq(p[0], c.n)) || [0, c.n])[1]; if (n.name && b.base && !b.where.length && !b.distinct){ const T = Q(n.name); b = {from: `${Q(b.base)} AS ${T}`, names: [n.name], where: [], full: b.full, scope: b.scope, cols: b.cols.map(c => Object.assign({}, c, {q: n.name, ref: T + '.' + c.ref.slice(c.ref.lastIndexOf('.') + 1)}))}; } b.cols = b.cols.map((c, i) => Object.assign({}, c, {q: n.name || c.q, n: nn(c, i)})); if (n.attrs || n.pairs) b.full = false; if (b.set) return Object.assign(wrap(Object.assign(b, {cols: b.cols.map((c, i) => Object.assign(c, {n: n.out.attrs[i].n}))})), {}); return b; }
      case 'agg': { let b = gen(n.a); if (b.set || b.group || b.distinct) b = wrap(b); const g = n.g.map(e => b.cols[look(b.cols, e)]); return Object.assign(b, {group: g.map(c => short(b, c.ref)), full: false, cols: g.concat(n.f.map(f => ({q: null, n: aggName(f), ref: `${/^AV/.test(f.fn) ? 'AVG' : f.fn}(${f.e ? expText(f.e, {sql: true, ref: ref(b.cols, b)}) : '*'})`}))), base: null}); }
      case 'union': case 'inter': case 'diff': { const side = x => { const b = gen(x); return render(b.set ? wrap(b) : b); }, a = side(n.a), b = side(n.b); return {set: `${a}\n${{union: 'UNION', inter: 'INTERSECT', diff: dialect === 'oracle' ? 'MINUS' : 'EXCEPT'}[n.op]}\n${b}`, cols: n.out.attrs.map(x => ({q: x.q, n: x.n, ref: x.n}))}; }
      case 'div': {
        let a = flat(gen(n.a)), b = gen(n.b); a = wrapD(a); const s = n.b.out.attrs.map(x => x.n), y = n.out.attrs, A2 = wrapD(flat(gen(n.a))), c = (B, x) => B.cols.find(z => eq(z.n, x)).ref; b = b.set ? wrap(b) : b;
        return {from: a.from, names: a.names, full: false, distinct: true, scope: a.scope, where: a.where.concat({t: `NOT EXISTS (\n  ${ind(render(b))}\n  ${dialect === 'oracle' ? 'MINUS' : 'EXCEPT'}\n  SELECT ${s.map(x => c(A2, x)).join(', ')}\n  FROM ${ind(A2.from)}\n  WHERE ${A2.where.map(w => par(w.t, w.or)).concat(y.map(x => `${c(A2, x.n)} = ${c(a, x.n)}`)).join(' AND ')}\n)`}), cols: y.map(x => a.cols.find(z => eq(z.n, x.n)))};
      }
      case 'join': {
        let A = flat(gen(n.a)), B = flat(gen(n.b)); const k = n.kind, outer = ['left', 'right', 'full'].includes(k), semi = k === 'semi' || k === 'anti';
        if (outer){ if (A.where.length) A = wrap(A); if (B.where.length || / JOIN /.test(B.from)) B = wrap(B); } else if (/ (LEFT|RIGHT|FULL) JOIN /.test(B.from) || (/ JOIN /.test(B.from) && !semi)) B = wrap(B);
        if (clash(A, B)){ B = alias(B); }
        const L = A.cols.map(c => Object.assign({}, c, {side: 0})), R = B.cols.map(c => Object.assign({}, c, {side: 1})), J = {scope: A.scope.concat(B.scope)};
        let on = null, drop = []; if (n.c) on = cond(n.c, L.concat(R), J).t; else if (k !== 'x'){ const com = (n.common || []).map(x => [L.find(c => eq(c.n, x)), R.find(c => eq(c.n, x))]); on = com.map(([a, b]) => `${a.ref} = ${b.ref}`).join(' AND ') || '1 = 1'; drop = com.map(p => p[1]); if (outer && k !== 'left') com.forEach(([a, b]) => { a.ref = `COALESCE(${a.ref}, ${b.ref})`; }); if (!outer) com.forEach(([a, b]) => { a.qs = [b.q]; }); }
        if (semi){ const w = B.where.map(x => par(x.t, x.or)).concat(on && on !== '1 = 1' ? [cond2(n.c, on)] : []); return Object.assign(A, {where: A.where.concat({t: `${k === 'anti' ? 'NOT ' : ''}EXISTS (\n  SELECT 1 FROM ${ind(B.from)}${w.length ? '\n  WHERE ' + w.join(' AND ') : ''}\n)`}), base: null}); }
        const strip = c => { const z = Object.assign({}, c); delete z.side; return z; };
        return {from: k === 'x' ? `${A.from} CROSS JOIN ${B.from}` : `${A.from}\n  ${{theta: '', nat: '', left: 'LEFT ', right: 'RIGHT ', full: 'FULL '}[k]}JOIN ${B.from} ON ${on}`, names: A.names.concat(B.names), where: A.where.concat(B.where), distinct: A.distinct || B.distinct, full: A.full && B.full && !drop.length, scope: J.scope, cols: L.map(strip).concat(R.filter(c => !drop.includes(c)).map(strip))};
      }
    }
  };
  const cond2 = (c, on) => c && c.k === 'or' ? `(${on})` : on;
  const wrapD = b => { const T = 'D' + (++nT); if (b.base && !b.where.length && b.full) return {from: `${Q(b.base)} AS ${T}`, names: [T], where: [], scope: b.scope, cols: b.cols.map(c => Object.assign({}, c, {ref: T + '.' + c.ref.slice(c.ref.lastIndexOf('.') + 1)}))}; const cs = list(b), x = render(b); return {from: `(\n  ${ind(x)}\n) AS ${T}`, names: [T], where: [], scope: cs.map(c => c.name), cols: cs.map(c => ({q: c.q, n: c.n, ref: `${T}.${Q(c.name)}`}))}; };
  const gen0proj = (b, n) => Object.assign(b, {distinct: true, full: false, cols: n.l.map(i => { const c = b.cols[look(b.cols, i.e)]; return {q: c.q, n: i.as || c.n, ref: c.ref}; })});
  let last = '', lastE = null;
  prog.forEach((s, i) => { const b = gen(s.e), end = i === prog.length - 1; const t = render(b); if (s.name){ const cs = b.set ? b.cols.map(c => c.n) : b.cols.map(c => c.name); if (!end) withs.push([s.name, t]); env[s.name.toLowerCase()] = {name: s.name, cols: cs, show: b.cols.map(c => c.n)}; } last = t; lastE = s; }); void lastE;
  const used = withs.filter(([n], i) => new RegExp(`\\b${n.replace(/[^\w]/g, '.')}\\b`, 'i').test(last + withs.slice(i + 1).map(w => w[1]).join('\n')));
  return (used.length ? 'WITH ' + used.map(([n, t]) => `${Q(n)} AS (\n  ${ind(t)}\n)`).join(',\n') + '\n' : '') + last + ';';
}

/* =====================================================================  SQL → algebra  */
class SelP extends ExpP {
  constructor(T){ super(T.filter(t => !isO(t, ';')), true); this.notes = []; }
  query(){ let a = this.block(); for (;;){ const op = this.w('UNION') ? 'union' : this.w('INTERSECT') ? 'inter' : this.w('EXCEPT', 'MINUS') ? 'diff' : null; if (!op) return a; if (this.w('ALL')) this.notes.push('UNION ALL keeps duplicates, but relational algebra works on sets, so duplicates are gone.'); a = {op, a, b: this.block()}; } }
  block(){
    if (this.o('(')){ const q = this.query(); this.need(')'); return q; } if (isW(this.t, 'WITH')) this.err('WITH is not supported here: put the query itself');
    if (!this.w('SELECT')) this.err('Write a SELECT statement'); const s = {items: [], from: null, where: null, group: [], having: null, distinct: false};
    s.distinct = this.w('DISTINCT'); this.w('ALL'); if (isW(this.t, 'TOP')){ this.i += 2; this.notes.push('TOP has no form in relational algebra, so it was left out.'); }
    do { if (this.o('*')) s.items.push({star: true}); else if (isName(this.t) && isO(this.T[this.i + 1], '.') && isO(this.T[this.i + 2], '*')){ s.items.push({star: true, q: this.t.v}); this.i += 3; } else { const e = this.cond(); let as = null; if (this.w('AS')) as = this.T[this.i++].v; else if (this.t && (this.t.t === 'qid' || this.t.t === 'dq' || (this.t.t === 'id' && !isW(this.t, 'FROM', 'WHERE', 'GROUP', 'ORDER', 'UNION', 'INTERSECT', 'EXCEPT', 'MINUS', 'INTO', 'HAVING', 'LIMIT')))) as = this.T[this.i++].v; s.items.push({e, as}); } } while (this.o(','));
    if (!this.w('FROM')) this.err('FROM is missing'); s.from = this.item(); while (this.o(',')) s.from = {op: 'join', kind: 'x', a: s.from, b: this.item()};
    if (this.w('WHERE')) s.where = this.cond(); if (this.w('GROUP')){ if (!this.w('BY')) this.err('Expected BY after GROUP'); do s.group.push(this.sum()); while (this.o(',')); } if (this.w('HAVING')) s.having = this.cond();
    if (this.w('ORDER')){ this.w('BY'); do { this.sum(); this.w('ASC', 'DESC'); } while (this.o(',')); s.order = true; this.notes.push('ORDER BY was left out: a relation is a set, so its tuples have no order.'); } if (this.w('LIMIT')){ this.i++; this.notes.push('LIMIT has no form in relational algebra, so it was left out.'); }
    return s;
  }
  item(){
    let a = this.src();
    for (;;){
      const nat = this.w('NATURAL'); let k = this.w('LEFT') ? 'left' : this.w('RIGHT') ? 'right' : this.w('FULL') ? 'full' : this.w('INNER') ? 'theta' : this.w('CROSS') ? 'x' : null; this.w('OUTER');
      if (!this.w('JOIN')){ if (k || nat) this.err('Expected JOIN'); return a; } k = k || 'theta'; const b = this.src(); let c = null;
      if (k !== 'x' && !nat){ if (this.w('ON')) c = this.cond(); else if (this.w('USING')){ this.need('('); do { const n = this.T[this.i++].v, x = {k: 'cmp', o: '=', l: {k: 'id', q: null, n}, r: {k: 'id', q: null, n}}; c = c ? {k: 'and', l: c, r: x} : x; } while (this.o(',')); this.need(')'); } else this.err('Expected ON after JOIN'); }
      a = {op: 'join', kind: nat && k === 'theta' ? 'nat' : k, c, a, b};
    }
  }
  src(){
    let r; if (this.o('(')){ if (isW(this.t, 'SELECT')){ r = {sub: this.query()}; } else r = this.item(); this.need(')'); } else { if (!isName(this.t)) this.err('Expected a table name'); let n = this.T[this.i++].v; if (this.o('.')) n = this.T[this.i++].v; r = {op: 'rel', name: n}; }
    let al = null; if (this.w('AS')) al = this.T[this.i++].v; else if (this.t && isName(this.t) && !isW(this.t, 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'ON', 'JOIN', 'LEFT', 'RIGHT', 'FULL', 'INNER', 'CROSS', 'NATURAL', 'UNION', 'INTERSECT', 'EXCEPT', 'MINUS', 'USING', 'LIMIT', 'OUTER', 'WITH')) al = this.T[this.i++].v;
    if (al && !(r.op === 'rel' && eq(r.name, al))) r = r.sub ? {sub: r.sub, al} : {op: 'ren', name: al, attrs: null, pairs: null, a: r}; return r;
  }
}
function sqlToAlg(sql, opt = {}){
  const st = C.statements(sql).filter(s => ['SELECT', '('].includes(s.tk[0].v.toUpperCase()))[0]; if (!st) throw new DbError('Write a SELECT statement to turn into algebra'); const p = new SelP(st.tk), q = p.query(); if (p.t) p.err(`"${p.t.v}" was not expected here`);
  const conj = c => c.k === 'and' ? conj(c.l).concat(conj(c.r)) : [c], join = l => l.length ? l.reduce((a, b) => ({k: 'and', l: a, r: b})) : null;
  const from = f => f.sub ? (f.al ? {op: 'ren', name: f.al, attrs: null, pairs: null, a: build(f.sub)} : build(f.sub)) : f.op === 'join' ? Object.assign({}, f, {a: from(f.a), b: from(f.b)}) : f.op === 'ren' ? Object.assign({}, f, {a: from(f.a)}) : f;
  const rels = n => n.op === 'rel' ? [n.name] : n.op === 'ren' && n.name ? [n.name] : [n.a, n.b].filter(Boolean).flatMap(rels);
  const build = s => {
    if (s.op) return {op: s.op, a: build(s.a), b: build(s.b)}; let t = from(s.from), W = s.where ? conj(s.where) : [];
    const plain = W.filter(c => c.k !== 'inq'), hasQ = c => c && typeof c === 'object' && (c.k === 'inq' || Object.values(c).some(hasQ)); if (plain.some(hasQ)) p.err('IN (SELECT …) can only be joined to the other conditions with AND here');
    if (opt.joins && t.op === 'join') t = push(t, plain); if (plain.length) t = {op: 'sel', c: join(plain), a: t};
    for (const c of W.filter(x => x.k === 'inq')){ const sub = build(c.q), item = !c.q.op && c.q.items[0]; if (!item || item.star || c.q.items.length > 1) p.err('The nested query after IN must select one column'); const e = item.as ? {k: 'id', q: null, n: item.as} : item.e; if (e.k !== 'id') p.err('The nested query after IN must select a column'); const l = c.e.k === 'id' && !c.e.q && eq(c.e.n, e.n) ? c.e : c.e; t = {op: 'join', kind: c.not ? 'anti' : 'semi', c: {k: 'cmp', o: '=', l: l.q ? l : Object.assign({}, l), r: {k: 'id', q: null, n: e.n}}, a: t, b: sub}; if (c.not) p.notes.push('NOT IN and ▷ differ when the nested query returns a NULL: NOT IN then gives no rows.'); }
    const aggs = [], sub = e => { if (!e || typeof e !== 'object') return e; if (e.k === 'fn'){ if (!AGG.has(e.n)) p.err(`${e.n}() has no form in relational algebra`); if (e.dis) p.err('COUNT(DISTINCT …): use π first, then ℱ COUNT'); const f = {fn: e.n === 'AVG' ? 'AVERAGE' : e.n, e: e.star ? null : e.a[0], as: null}, h = aggs.find(x => aggName(Object.assign({}, x, {as: null})) === aggName(f)); if (!h) aggs.push(f); return {k: 'id', q: null, n: aggName(h || f), agg: h || f}; } const o = {}; for (const k in e) o[k] = sub(e[k]); return o; };
    const items = s.items.map(i => i.star ? i : {e: sub(i.e), as: i.as}); const hv = s.having ? sub(s.having) : null;
    if (aggs.length || s.group.length){
      items.forEach(i => { if (i.e && i.e.agg && i.as){ const old = aggName(i.e.agg); i.e.agg.as = i.as; const fix = e => { if (e && typeof e === 'object'){ if (e.k === 'id' && !e.q && e.n === old) e.n = i.as; Object.values(e).forEach(fix); } }; fix(hv); items.forEach(z => fix(z.e)); i.as = null; } });
      t = {op: 'agg', g: s.group, f: aggs, a: t}; if (!aggs.length) t = {op: 'proj', l: s.group.map(e => ({e})), a: t.a}; if (hv) t = {op: 'sel', c: hv, a: t};
      const want = items.map(i => i.star ? '*' : i.e.k === 'id' ? i.e.n + (i.as || '') : '?').join(), got = s.group.map(e => e.n).concat(aggs.map(aggName)).join(); if (want !== got) t = {op: 'proj', l: items.map(i => i.as ? i : {e: i.e}), a: t}; return clean(t);
    }
    if (items.length === 1 && items[0].star && !items[0].q) return t; if (items.some(i => i.star)){ if (!opt.S) p.err('Write the column names instead of table.*'); return {op: 'proj', l: items.flatMap(i => { if (!i.star) return [i.as ? i : {e: i.e}]; const nm = i.q; const base = (function f(n){ return n.op === 'rel' ? (eq(n.name, nm) ? n.name : null) : n.op === 'ren' && eq(n.name || '', nm) && n.a.op === 'rel' ? n.a.name : [n.a, n.b].filter(Boolean).map(f).find(Boolean); })(t), tb = base && findT(opt.S, base); if (!tb) p.err(`Write the column names instead of ${nm}.*`); return tb.cols.map(c => ({e: {k: 'id', q: nm, n: c.name}})); }), a: t}; }
    return {op: 'proj', l: items.map(i => i.as && !(i.e.k === 'id' && eq(i.e.n, i.as)) ? i : {e: i.e}), a: t};
  };
  const clean = t => t; void rels;
  /* σ over × → ⋈, and conditions on one table move down to it (needs the columns of each table) */
  const colsOf = n => { if (!opt.S) return null; if (n.op === 'rel'){ const t = findT(opt.S, n.name); return t ? t.cols.map(c => ({q: n.name, n: c.name})) : null; } if (n.op === 'ren' && n.name && !n.attrs && !n.pairs){ const c = colsOf(n.a); return c && c.map(x => ({q: n.name, n: x.n})); } if (n.op === 'sel') return colsOf(n.a); if (n.op === 'join' && ['x', 'theta'].includes(n.kind)){ const a = colsOf(n.a), b = colsOf(n.b); return a && b ? a.concat(b) : null; } return null; };
  const ids = e => !e || typeof e !== 'object' ? [] : e.k === 'id' ? [e] : Object.values(e).flatMap(ids), fits = (c, cols) => cols && ids(c).every(e => cols.filter(x => eq(x.n, e.n) && (!e.q || eq(x.q, e.q))).length === 1);
  const push = (t, conds) => {
    if (t.op === 'join' && ['x', 'theta'].includes(t.kind)){
      const A = colsOf(t.a), B = colsOf(t.b), a = [], b = [], here = []; for (let i = conds.length - 1; i >= 0; i--){ const c = conds[i]; if (!ids(c).length) continue; const fa = fits(c, A), fb = fits(c, B); if (fa && fb) continue; if (fa) a.unshift(c); else if (fb) b.unshift(c); else if (A && B && fits(c, A.concat(B))) here.unshift(c); else continue; conds.splice(i, 1); }
      const na = push(t.a, a), nb = push(t.b, b), c = join((t.c ? [t.c] : []).concat(here)); return {op: 'join', kind: c ? 'theta' : 'x', c, a: na, b: nb};
    }
    if (conds.length){ const c = join(conds.splice(0)); return {op: 'sel', c, a: t}; } return t;
  };
  return {prog: [{name: null, e: build(q)}], notes: [...new Set(p.notes)]};
}
root.dbrun = {Engine, parseAlg, algText, label, evalAlg, runAlg, algToSQL, sqlToAlg, expText, SelP};
if (typeof module !== 'undefined') module.exports = root.dbrun;
})(typeof window !== 'undefined' ? (window.EC = window.EC || {}) : this);
