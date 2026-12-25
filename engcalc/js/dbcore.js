/* Database engine (course CS 215): no DOM, works in the browser and in node.
   Three forms of one design and every conversion between them:
     ERD     {nodes, links}   Chen notation: strong / weak entities, simple, composite, multivalued, derived and key
                              attributes, relationships with 1 / N / M and total / partial, specialization (EERD)
     Schema  {tables}         columns, primary / foreign / unique keys, checks
     SQL     text             CREATE / ALTER / DROP parsed from SQL Server, MySQL, Oracle and SQLite spellings
   erdToSchema follows the 7 mapping steps; "book" and "lab" differ where the lecture and the lab slides differ.
   Also: SQL → SQLite translation, sample rows, normalization (closure, keys, cover, 1NF–BCNF), layouts. */
(function(root){
'use strict';
const lc = s => String(s).toLowerCase();
const eq = (a, b) => lc(a) === lc(b);
const has = (arr, x) => arr.some(y => eq(y, x));
const uid = (() => { let n = 0; return p => p + (++n).toString(36) + Math.random().toString(36).slice(2, 6); })();
const clean = s => String(s).trim().replace(/[^\p{L}\p{N}_#$]+/gu, '_').replace(/^_+|_+$/g, '') || 'X';
class DbError extends Error { constructor(msg, line){ super(msg); this.line = line; } }

/* =====================================================================  tokens  */
const OPEN = {"'": "'", '‘': '’', '’': '’', '"': '"', '“': '”', '`': '`', '[': ']'};
function tokens(src){
  const out = []; let i = 0, line = 1; const n = src.length;
  const push = (t, v, s, e, l) => out.push({t, v, s, e, line: l || line, nl: out.length ? src.slice(out[out.length - 1].e, s).includes('\n') : true});
  while (i < n){
    const c = src[i];
    if (c === '\n'){ line++; i++; continue; }
    if (/\s/.test(c) || c === '\u200b' || c === '\ufeff'){ i++; continue; }
    if ((c === '-' && src[i + 1] === '-') || (c === '#' && /\s/.test(src[i + 1] || ' '))){ while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*'){ const j = src.indexOf('*/', i + 2), e = j < 0 ? n : j + 2; line += (src.slice(i, e).match(/\n/g) || []).length; i = e; continue; }
    const s = i;
    if (c === "'" || c === '‘' || c === '’'){
      let v = ''; const l0 = line; i++;
      for (;;){
        if (i >= n) throw new DbError('A text value is not closed: add the missing \'', l0);
        const d = src[i];
        if (d === "'" || d === '’' || d === '‘'){ if (d === "'" && src[i + 1] === "'"){ v += "'"; i += 2; continue; } i++; break; }
        if (d === '\n') line++;
        v += d; i++;
      }
      push('str', v, s, i, l0); continue;
    }
    if (c === '"' || c === '“' || c === '”' || c === '`' || c === '['){
      const close = c === '[' ? ']' : c === '`' ? '`' : null, l0 = line; let v = ''; i++;
      while (i < n && !(close ? src[i] === close : '"”“'.includes(src[i]))){ if (src[i] === '\n') line++; v += src[i++]; }
      if (i >= n) throw new DbError(`A name is not closed: add the missing ${close || '"'}`, l0);
      i++; push(c === '`' || c === '[' ? 'qid' : 'dq', v, s, i, l0); continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))){
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i, i + 60)); i += m[0].length; push('num', m[0], s, i); continue;
    }
    if (/[\p{L}_@#$]/u.test(c)){ while (i < n && /[\p{L}\p{N}_@#$]/u.test(src[i])) i++; push('id', src.slice(s, i), s, i); continue; }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>', '!=', '||', '==', ':='].includes(two)){ i += 2; push('op', two, s, i); continue; }
    i++; push('op', c, s, i);
  }
  return out;
}
const isW = (t, ...w) => !!t && t.t === 'id' && w.includes(t.v.toUpperCase());
const isO = (t, v) => !!t && t.t === 'op' && t.v === v;
const isName = t => !!t && (t.t === 'id' || t.t === 'qid' || t.t === 'dq');

/* one entry per statement, also when the ; or GO between two statements is missing */
function statements(src){
  const T = tokens(src), out = []; let cur = [], depth = 0, trig = false;
  const flush = () => { if (cur.length) out.push({tk: cur, text: src.slice(cur[0].s, cur[cur.length - 1].e), line: cur[0].line, s: cur[0].s, e: cur[cur.length - 1].e}); cur = []; depth = 0; trig = false; };
  T.forEach((t, i) => {
    const p = cur[cur.length - 1], nx = T[i + 1];
    if (isO(t, ';') && !(trig && !isW(p, 'END'))){ flush(); return; }
    if (isW(t, 'GO') && t.nl && (!nx || nx.nl)){ flush(); return; }
    if (cur.length && depth === 0 && t.nl && t.t === 'id' && !trig){
      const f = cur[0].v.toUpperCase(), w = t.v.toUpperCase();
      const prevOk = !(p.t === 'id' && ['ON', 'FOR', 'OR', 'AFTER', 'BEFORE', 'OF', 'AS', 'THEN'].includes(p.v.toUpperCase())) && !(p.t === 'op' && p.v !== ')' && p.v !== '*');
      if (prevOk && ['CREATE', 'INSERT', 'ALTER', 'DROP', 'UPDATE', 'DELETE', 'TRUNCATE'].includes(w) && !(f === 'ALTER' && isW(nx, 'COLUMN', 'CONSTRAINT', 'PRIMARY', 'FOREIGN', 'KEY')) && !(f === 'WITH')) flush();
      else if (prevOk && w === 'SELECT' && !isW(p, 'UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'MINUS', 'DISTINCT') && !(f === 'INSERT' && !cur.some(x => isW(x, 'VALUES', 'SELECT'))) && f !== 'WITH' && !(f === 'CREATE' && cur.length < 6)) flush();
    }
    if (isO(t, '(')) depth++; else if (isO(t, ')')) depth--;
    cur.push(t);
    if (cur.length < 6 && isW(cur[0], 'CREATE') && isW(t, 'TRIGGER', 'PROCEDURE', 'FUNCTION')) trig = true;
  });
  flush();
  return out;
}

/* =====================================================================  schema model  */
const newTable = name => ({name, cols: [], pk: [], fks: [], uqs: [], checks: []});
const findT = (S, name) => S.tables.find(t => eq(t.name, name));
const findC = (t, name) => t && t.cols.find(c => eq(c.name, name));

function typeInfo(type){
  const m = /^\s*([a-z_0-9 ]+?)\s*(?:\(\s*([^)]*)\))?\s*$/i.exec(type || '') || [];
  const b = (m[1] || '').toUpperCase().replace(/\s+/g, ' ').trim(), a = (m[2] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (/^(TINYINT|SMALLINT|MEDIUMINT|BIGINT|INT|INTEGER|SERIAL|INT4|INT8|YEAR)( UNSIGNED)?$/.test(b)) return {k: 'int', b, a};
  if (b === 'NUMBER') return a.length === 1 || (a.length > 1 && +a[1] === 0) ? {k: 'int', b, a} : {k: 'num', b, a};
  if (/^(DECIMAL|DEC|NUMERIC|FLOAT|REAL|DOUBLE|DOUBLE PRECISION|MONEY|SMALLMONEY)$/.test(b)) return {k: 'num', b, a};
  if (/^(DATE)$/.test(b)) return {k: 'date', b, a};
  if (/^(DATETIME|DATETIME2|SMALLDATETIME|TIMESTAMP)$/.test(b)) return {k: 'datetime', b, a};
  if (b === 'TIME') return {k: 'time', b, a};
  if (/^(BIT|BOOL|BOOLEAN)$/.test(b)) return {k: 'bool', b, a};
  if (/^(BLOB|IMAGE|VARBINARY|BINARY|LONGBLOB|RAW|MEDIUMBLOB)$/.test(b)) return {k: 'blob', b, a};
  if (/^(TEXT|CLOB|NTEXT|LONGTEXT|MEDIUMTEXT)$/.test(b)) return {k: 'long', b, a};
  if (/CHAR/.test(b)) return {k: 'text', b, a, fixed: !/VAR/.test(b)};
  return {k: b ? 'text' : 'text', b, a, other: true};
}
/* a sensible type from the attribute's name (the ERD does not carry types) */
function guessType(name){
  const n = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_'), w = n.split('_');
  const any = (...x) => x.some(k => w.includes(k)), end = (...x) => x.some(k => n.endsWith(k));
  if (any('ssn') || end('ssn')) return 'CHAR(9)';
  if (end('date', 'birthday', 'dob') || any('date', 'bdate', 'dob')) return 'DATE';
  if (any('datetime', 'timestamp')) return 'DATETIME';
  if (end('time')) return 'TIME';
  if (any('phone', 'mobile', 'tel', 'fax') || end('phone', 'phoneno', 'mobile')) return 'VARCHAR(20)';
  if (any('isbn', 'barcode', 'plate') || end('isbn', 'barcode', 'plate', 'platenumber', 'plateno', 'plate_no', 'plate_number')) return 'VARCHAR(20)';
  if (any('license', 'licence') || /licen[sc]e/.test(n)) return 'VARCHAR(30)';
  if (any('sex', 'gender') || end('gender')) return 'CHAR(1)';
  if (/(price|salary|cost|amount|total|fee|rate|balance|hours|gpa|weight|payment_value)$/.test(n) || any('price', 'salary', 'amount', 'cost', 'fee', 'gpa')) return 'DECIMAL(10,2)';
  if (/(^|_)(id|no|num|number|code|cd|qty|quantity|count|age|year|stock|capacity|level|floor|grade|credits|size|speed)$/.test(n) || /[a-z](id|no|num|qty|quantity|year|number)$/.test(n)) return 'INT';
  if (any('address', 'description', 'email', 'title') || end('address', 'description', 'email', 'title')) return 'VARCHAR(100)';
  return 'VARCHAR(50)';
}

/* =====================================================================  SQL → schema  */
const SKIP_WORDS = new Set(['CLUSTERED', 'NONCLUSTERED', 'ASC', 'DESC', 'UNSIGNED', 'ZEROFILL', 'ENABLE', 'DISABLE', 'VISIBLE', 'DEFERRABLE', 'INITIALLY', 'DEFERRED', 'IMMEDIATE']);
class P {
  constructor(st, src){ this.T = st.tk; this.i = 0; this.src = src; }
  get t(){ return this.T[this.i]; }
  get line(){ const x = this.t || this.T[this.T.length - 1]; return x ? x.line : 1; }
  err(m){ throw new DbError(m, this.line); }
  w(...x){ if (isW(this.t, ...x)){ this.i++; return true; } return false; }
  seq(...x){ if (x.every((k, j) => isW(this.T[this.i + j], k))){ this.i += x.length; return true; } return false; }
  o(v){ if (isO(this.t, v)){ this.i++; return true; } return false; }
  need(v){ if (!this.o(v)) this.err(`Expected "${v}"${this.t ? ` before "${this.t.v}"` : ' at the end'}`); }
  name(what = 'a name'){
    if (!isName(this.t)) this.err(`Expected ${what}${this.t ? `, found "${this.t.v}"` : ''}`);
    let v = this.T[this.i++].v;
    while (isO(this.t, '.') && isName(this.T[this.i + 1])){ this.i++; v = this.T[this.i++].v; } // dbo.Student → Student
    return v;
  }
  list(){ this.need('('); const r = []; do { r.push(this.name('a column')); if (this.o('(')) { while (this.t && !this.o(')')) this.i++; } while (this.w('ASC', 'DESC')); } while (this.o(',')); this.need(')'); return r; }
  parens(){ this.need('('); const s = this.t && this.t.s; let d = 1; while (this.t){ if (isO(this.t, '(')) d++; if (isO(this.t, ')') && --d === 0){ const e = this.t.s; this.i++; return this.src.slice(s, e).trim(); } this.i++; } this.err('A ")" is missing'); }
}
function parseType(p){
  if (!p.t || p.t.t !== 'id') return '';
  const stop = new Set(['NOT', 'NULL', 'PRIMARY', 'UNIQUE', 'DEFAULT', 'CHECK', 'REFERENCES', 'CONSTRAINT', 'IDENTITY', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'COLLATE', 'GENERATED', 'COMMENT', 'FOREIGN']);
  if (stop.has(p.t.v.toUpperCase())) return '';
  let s = p.T[p.i++].v.toUpperCase();
  if (s === 'DOUBLE' && p.w('PRECISION')) s = 'DOUBLE PRECISION';
  if (s === 'CHARACTER' || s === 'CHAR' || s === 'NCHAR'){ if (p.w('VARYING')) s = 'VARCHAR'; else if (s === 'CHARACTER') s = 'CHAR'; }
  if (isO(p.t, '(')) s += '(' + p.parens().replace(/\s+/g, '').replace(/(\d+)(BYTE|CHAR)$/i, '$1').toUpperCase() + ')';
  while (p.w('UNSIGNED', 'ZEROFILL')) ;
  return s;
}
function refClause(p, fk){
  fk.ref = p.name('the referenced table'); fk.rcols = isO(p.t, '(') ? p.list() : [];
  for (;;){
    if (p.w('ON')){ const k = p.w('DELETE') ? 'del' : p.w('UPDATE') ? 'upd' : p.err('Expected DELETE or UPDATE after ON'); let a = p.T[p.i++]; a = a ? a.v.toUpperCase() : ''; if (a === 'SET' || a === 'NO') a += ' ' + (p.T[p.i++] || {v: ''}).v.toUpperCase(); if (a !== 'NO ACTION') fk[k] = a; }
    else if (p.w('MATCH')) p.i++; else if (p.t && p.t.t === 'id' && SKIP_WORDS.has(p.t.v.toUpperCase())) p.i++; else break;
  }
  return fk;
}
function tableConstraint(p, t){
  let name = null; const at = p.i;
  if (p.w('CONSTRAINT')) name = p.name('a constraint name');
  if (p.seq('PRIMARY', 'KEY')){ while (p.w('CLUSTERED', 'NONCLUSTERED')) ; t.pk = p.list(); if (name) t.pkName = name; return true; }
  if (p.seq('FOREIGN', 'KEY')){ if (isName(p.t)) p.i++; const fk = {cols: p.list()}; if (name) fk.name = name; if (!p.w('REFERENCES')) p.err('Expected REFERENCES after FOREIGN KEY (…)'); t.fks.push(refClause(p, fk)); return true; }
  if (isW(p.t, 'UNIQUE') && (name || isO(p.T[p.i + 1], '(') || isW(p.T[p.i + 1], 'KEY', 'INDEX', 'CLUSTERED', 'NONCLUSTERED') || isO(p.T[p.i + 2], '('))){ p.i++; while (p.w('KEY', 'INDEX', 'CLUSTERED', 'NONCLUSTERED')) ; if (isName(p.t)) p.i++; const cols = p.list(); t.uqs.push(name ? {cols, name} : {cols}); return true; }
  if (isW(p.t, 'CHECK') && isO(p.T[p.i + 1], '(')){ p.i++; const e = p.parens(); t.checks.push(name ? {e, name} : {e}); return true; }
  if (isW(p.t, 'INDEX', 'KEY') && (isO(p.T[p.i + 1], '(') || isO(p.T[p.i + 2], '('))){ p.i++; if (isName(p.t)) p.i++; p.list(); return true; }
  if (name) p.err('Expected PRIMARY KEY, FOREIGN KEY, UNIQUE or CHECK after CONSTRAINT ' + name);
  p.i = at; return false;
}
function columnDef(p, t){
  const c = {name: p.name('a column name'), type: ''}; c.type = parseType(p) || 'VARCHAR(50)';
  let cn = null;
  for (;;){
    if (p.w('CONSTRAINT')){ cn = p.name('a constraint name'); continue; }
    if (p.seq('NOT', 'NULL')) c.nn = true;
    else if (p.w('NULL')) ;
    else if (p.seq('PRIMARY', 'KEY')){ if (!has(t.pk, c.name)) t.pk.push(c.name); if (cn) t.pkName = cn; while (p.w('CLUSTERED', 'NONCLUSTERED', 'ASC', 'DESC')) ; }
    else if (p.w('UNIQUE')){ p.w('KEY'); t.uqs.push(cn ? {cols: [c.name], name: cn} : {cols: [c.name]}); }
    else if (p.w('DEFAULT')){ if (isO(p.t, '(')) c.def = p.parens(); else { const s = p.t.s; p.i++; if (isO(p.T[p.i - 1], '-')) p.i++; let e = p.T[p.i - 1].e; if (isO(p.t, '(')){ p.parens(); e = p.T[p.i - 1].e; } c.def = p.src.slice(s, e).replace(/[‘’]/g, "'"); } }
    else if (p.w('CHECK')){ const e = p.parens(); t.checks.push(cn ? {e, name: cn} : {e}); }
    else if (p.w('REFERENCES')){ const fk = {cols: [c.name]}; if (cn) fk.name = cn; t.fks.push(refClause(p, fk)); }
    else if (p.w('IDENTITY')){ c.ai = true; if (isO(p.t, '(')) p.parens(); }
    else if (p.w('AUTO_INCREMENT', 'AUTOINCREMENT')) c.ai = true;
    else if (p.w('GENERATED')){ while (p.w('ALWAYS', 'BY', 'DEFAULT', 'ON', 'NULL', 'AS')) ; if (p.w('IDENTITY')){ c.ai = true; if (isO(p.t, '(')) p.parens(); } else if (isO(p.t, '(')){ p.parens(); p.w('STORED', 'VIRTUAL'); } }
    else if (p.w('COLLATE', 'COMMENT')) p.i++;
    else if (p.t && p.t.t === 'id' && SKIP_WORDS.has(p.t.v.toUpperCase())) p.i++;
    else break;
    cn = null;
  }
  return c;
}
/* applies one DDL statement to the schema; returns {op, table} or null when it is not DDL about tables */
function applyDDL(S, st, src){
  const p = new P(st, src);
  if (p.w('CREATE')){
    while (p.w('GLOBAL', 'LOCAL', 'TEMPORARY', 'TEMP')) ;
    if (!p.w('TABLE')) return null;
    const ine = p.seq('IF', 'NOT', 'EXISTS'), name = p.name('a table name');
    if (isW(p.t, 'AS')) return null;
    if (findT(S, name)){ if (ine) return {op: 'none'}; throw new DbError(`There is already a table named ${name}`, st.line); }
    const t = newTable(name); p.need('(');
    for (;;){
      if (p.o(')')) break;
      if (!tableConstraint(p, t)){ const c = columnDef(p, t); if (findC(t, c.name)) p.err(`Column ${c.name} is written twice in ${name}`); t.cols.push(c); }
      if (p.o(',')) continue;
      if (p.o(')')) break;
      p.err(p.t ? `Expected "," or ")" before "${p.t.v}" in ${name}` : `The ")" that closes CREATE TABLE ${name} is missing`);
    }
    finishTable(S, t, st.line); S.tables.push(t); return {op: 'create', table: t};
  }
  if (p.w('DROP')){
    if (!p.w('TABLE')) return null;
    const ie = p.seq('IF', 'EXISTS'), gone = [];
    do { const n = p.name('a table name'), t = findT(S, n); if (!t){ if (ie) continue; throw new DbError(`There is no table named ${n}`, st.line); } gone.push(t); } while (p.o(','));
    const casc = p.w('CASCADE');
    for (const t of gone){
      const by = S.tables.find(x => !gone.includes(x) && x.fks.some(f => eq(f.ref, t.name)));
      if (by && !casc) throw new DbError(`${t.name} cannot be dropped: ${by.name} has a foreign key to it. Drop ${by.name} (or its foreign key) first.`, st.line);
      if (by) S.tables.forEach(x => { x.fks = x.fks.filter(f => !eq(f.ref, t.name)); });
    }
    S.tables = S.tables.filter(t => !gone.includes(t)); return {op: 'drop', tables: gone};
  }
  if (p.w('ALTER')){
    if (!p.w('TABLE')) return null;
    p.seq('IF', 'EXISTS'); const n = p.name('a table name'), t0 = findT(S, n);
    if (!t0) throw new DbError(`There is no table named ${n}`, st.line);
    const t = JSON.parse(JSON.stringify(t0)), ren = {}; let newName = null;
    p.w('WITH') && (p.w('CHECK', 'NOCHECK'));
    const dropCol = c => {
      if (!findC(t, c)) p.err(`${t.name} has no column ${c}`);
      if (has(t.pk, c)) p.err(`${c} is in the primary key of ${t.name}: drop the primary key first`);
      const by = S.tables.find(x => x.fks.some(f => eq(f.ref, t.name) && has(f.rcols, c)));
      if (by) p.err(`${c} is referenced by a foreign key of ${by.name}`);
      t.cols = t.cols.filter(x => !eq(x.name, c)); t.fks = t.fks.filter(f => !has(f.cols, c)); t.uqs = t.uqs.filter(u => !has(u.cols, c));
    };
    const change = c => { const o = findC(t, c.name); if (!o) p.err(`${t.name} has no column ${c.name}`); const old = {def: o.def, ai: o.ai}; Object.assign(o, {type: c.type, nn: !!c.nn}, c.def != null ? {def: c.def} : {def: old.def}, {ai: c.ai || old.ai}); };
    let last = null;
    do {
      const verb = p.w('ADD') ? 'add' : p.w('DROP') ? 'drop' : p.w('MODIFY') ? 'mod' : p.w('ALTER') ? 'alter' : p.w('RENAME') ? 'ren' : p.w('CHANGE') ? 'chg' : p.w('NOCHECK', 'CHECK', 'ENABLE', 'DISABLE') ? 'skip' : last === 'add' ? 'add' : last === 'drop' ? 'drop' : p.err('Expected ADD, DROP, MODIFY, ALTER COLUMN or RENAME');
      last = verb;
      if (verb === 'skip'){ while (p.t && !isO(p.t, ',')) p.i++; }
      else if (verb === 'add'){
        const par = isO(p.t, '(') ? p.o('(') : false;
        do { if (!tableConstraint(p, t)){ p.w('COLUMN'); const c = columnDef(p, t); if (findC(t, c.name)) p.err(`${t.name} already has a column ${c.name}`); t.cols.push(c); while (p.w('FIRST')) ; if (p.w('AFTER')) p.i++; } } while (par && p.o(','));
        if (par) p.need(')');
      } else if (verb === 'drop'){
        if (p.seq('PRIMARY', 'KEY')){ t.pk = []; delete t.pkName; }
        else if (p.seq('FOREIGN', 'KEY') || p.w('CONSTRAINT', 'CHECK', 'INDEX', 'KEY')){
          p.seq('IF', 'EXISTS'); const c = p.name('a constraint name'); let hit = false;
          if (t.pkName && eq(t.pkName, c)){ t.pk = []; delete t.pkName; hit = true; }
          for (const k of ['fks', 'uqs', 'checks']){ const b = t[k].length; t[k] = t[k].filter(x => !(x.name && eq(x.name, c))); if (t[k].length < b) hit = true; }
          if (!hit) p.err(`${t.name} has no constraint named ${c}`); p.w('CASCADE');
        } else { p.w('COLUMN'); p.seq('IF', 'EXISTS'); const par = p.o('('); do dropCol(p.name('a column')); while (par && p.o(',')); if (par) p.need(')'); p.w('CASCADE', 'RESTRICT'); if (p.w('CONSTRAINTS')) ; }
      } else if (verb === 'mod'){ p.w('COLUMN'); const par = p.o('('); do change(columnDef(p, t)); while (par && p.o(',')); if (par) p.need(')'); }
      else if (verb === 'alter'){
        p.w('COLUMN'); const at = p.i, cn = p.name('a column'), c = findC(t, cn); if (!c) p.err(`${t.name} has no column ${cn}`);
        if (p.seq('SET', 'DEFAULT')){ const s = p.t.s; let e = p.t.e; p.i++; if (isO(p.T[p.i - 1], '-') && p.t){ e = p.t.e; p.i++; } c.def = src.slice(s, e); }
        else if (p.seq('DROP', 'DEFAULT')) delete c.def;
        else if (p.seq('SET', 'NOT', 'NULL')) c.nn = true; else if (p.seq('DROP', 'NOT', 'NULL')) c.nn = false;
        else { if (p.w('TYPE') || p.seq('SET', 'DATA', 'TYPE')) c.type = parseType(p); else { p.i = at; change(columnDef(p, t)); } }
      } else if (verb === 'ren'){
        if (p.w('TO')) newName = p.name('a new name');
        else { p.w('COLUMN'); const a = p.name('a column'); if (!p.w('TO')) p.err('Expected TO'); renameCol(p, a, p.name('a new name')); }
      } else if (verb === 'chg'){ p.w('COLUMN'); const a = p.name('a column'), at = p.i; const b = p.name('a column'); if (!eq(a, b)) renameCol(p, a, b); p.i = at; change(columnDef(p, t)); }
    } while (p.o(','));
    if (p.t) p.err(`"${p.t.v}" was not expected here`);
    function renameCol(q, a, b){
      const c = findC(t, a); if (!c) q.err(`${t.name} has no column ${a}`); if (findC(t, b) && !eq(a, b)) q.err(`${t.name} already has a column ${b}`);
      const f = x => eq(x, a) ? b : x; ren[lc(b)] = c.name; c.name = b; t.pk = t.pk.map(f); t.fks.forEach(k => { k.cols = k.cols.map(f); if (eq(k.ref, t.name)) k.rcols = k.rcols.map(f); }); t.uqs.forEach(u => { u.cols = u.cols.map(f); });
      S.tables.forEach(x => { if (x !== t0) x.fks.forEach(k => { if (eq(k.ref, t.name)) k.rcols = k.rcols.map(f); }); });
    }
    if (newName){ if (findT(S, newName) && !eq(newName, t.name)) throw new DbError(`There is already a table named ${newName}`, st.line); S.tables.forEach(x => x.fks.forEach(f => { if (eq(f.ref, t0.name)) f.ref = newName; })); t.fks.forEach(f => { if (eq(f.ref, t0.name)) f.ref = newName; }); t.name = newName; }
    const S2 = {tables: S.tables.map(x => x === t0 ? t : x)};
    finishTable(S2, t, st.line);
    S.tables[S.tables.indexOf(t0)] = t; return {op: 'alter', table: t, old: t0, ren};
  }
  return null;
}
function finishTable(S, t, line){
  const fix = (tb, c, what) => { const x = findC(tb, c); if (!x) throw new DbError(`${what}: ${tb.name} has no column ${c}`, line); return x.name; };
  if (!t.cols.length) throw new DbError(`${t.name} has no columns`, line);
  t.pk = t.pk.map(c => fix(t, c, 'PRIMARY KEY'));
  t.uqs.forEach(u => { u.cols = u.cols.map(c => fix(t, c, 'UNIQUE')); });
  t.fks.forEach(f => { f.cols = f.cols.map(c => fix(t, c, 'FOREIGN KEY')); const r = eq(f.ref, t.name) ? t : findT(S, f.ref); if (r) resolveFk(f, r, t, line); });
}
function resolveFk(f, r, t, line){
  f.ref = r.name; if (!f.rcols.length) f.rcols = r.pk.slice();
  f.rcols = f.rcols.map(c => { const x = findC(r, c); if (!x) throw new DbError(`Foreign key of ${t.name}: ${r.name} has no column ${c}`, line); return x.name; });
  if (r.pk.length && !(f.rcols.length === r.pk.length && f.rcols.every(c => has(r.pk, c))) && !r.uqs.some(u => u.cols.length === f.rcols.length && f.rcols.every(c => has(u.cols, c)))) throw new DbError(`Foreign key of ${t.name}: it must point at the primary key of ${r.name} (${r.pk.join(', ')}) or at a UNIQUE column, not at ${f.rcols.join(', ')}`, line);
  if (f.rcols.length !== f.cols.length) throw new DbError(`Foreign key of ${t.name} to ${r.name}: ${f.cols.length} column(s) cannot point at ${f.rcols.length}`, line);
}
/* Reads every CREATE / ALTER / DROP TABLE in the text. Other statements are returned in `rest`. */
function sqlToSchema(src){
  const S = {tables: []}, rest = [], notes = [];
  for (const st of statements(src)){ const r = applyDDL(S, st, src); if (!r) rest.push(st); }
  for (const t of S.tables) for (const f of t.fks.slice()){
    const r = findT(S, f.ref);
    if (!r){ notes.push(`${t.name} refers to ${f.ref}, but there is no such table: the foreign key was left out.`); t.fks.splice(t.fks.indexOf(f), 1); continue; }
    resolveFk(f, r, t);
  }
  return {schema: S, rest, notes};
}

/* =====================================================================  schema → SQL  */
const DIALECTS = {mssql: 'SQL Server', mysql: 'MySQL', oracle: 'Oracle', sqlite: 'SQLite'};
const RESERVED = new Set('ADD ALL ALTER AND ANY AS ASC BETWEEN BY CASE CHECK COLUMN COMMIT CONSTRAINT CREATE CROSS CURRENT DATE DEFAULT DELETE DESC DISTINCT DROP ELSE END EXISTS FOR FOREIGN FROM FULL FUNCTION GRANT GROUP HAVING IN INDEX INNER INSERT INTERSECT INTO IS JOIN KEY KEYS LEFT LEVEL LIKE LIMIT MODE NATURAL NOT NULL NUMBER OF ON OPTION OR ORDER OUTER PLAN PRIMARY PROCEDURE PUBLIC READ REFERENCES RIGHT ROW ROWS SCHEMA SELECT SESSION SET SIZE TABLE THEN TO TOP TRANSACTION TRIGGER UNION UNIQUE UPDATE USER USE VALUES VIEW WHEN WHERE WITH FILE COMMENT RANK SYSTEM'.split(' '));
const SOFT = new Set(['DATE', 'LEVEL', 'SIZE', 'NUMBER', 'MODE', 'COMMENT', 'RANK', 'SYSTEM', 'ROW', 'ROWS', 'SESSION', 'FILE', 'READ', 'LIMIT', 'KEYS', 'KEY']); // only Oracle reserves these, or MySQL
function q(name, d = 'mssql'){
  const up = name.toUpperCase(), bad = !/^[A-Za-z_][A-Za-z0-9_$#]*$/.test(name) || (RESERVED.has(up) && !(SOFT.has(up) && (d === 'mssql' || d === 'sqlite') && up !== 'KEY')) || (d === 'mysql' && /#/.test(name));
  if (!bad) return name;
  return d === 'mssql' ? `[${name}]` : d === 'mysql' ? '`' + name + '`' : `"${name}"`;
}
function dialectType(type, d){
  const i = typeInfo(type), len = i.a[0], ps = i.a.length ? `(${i.a.join(',')})` : '';
  const N = {tiny: i.b};
  switch (i.k){
    case 'int': if (d === 'oracle') return i.b === 'NUMBER' ? `NUMBER${ps}` : 'NUMBER(10)'; if (d === 'sqlite') return 'INTEGER'; if (i.b === 'NUMBER' || i.b === 'SERIAL' || i.b === 'YEAR' || (d === 'mssql' && i.b === 'MEDIUMINT')) return 'INT'; return N.tiny === 'INTEGER' ? 'INT' : N.tiny;
    case 'num': if (d === 'oracle') return /^(FLOAT|REAL|DOUBLE)/.test(i.b) ? 'FLOAT' : 'NUMBER' + (ps || (/MONEY/.test(i.b) ? '(19,4)' : '')); if (d === 'sqlite') return /^(FLOAT|REAL|DOUBLE)/.test(i.b) ? 'REAL' : `DECIMAL${ps}`; if (/MONEY/.test(i.b)) return d === 'mssql' ? i.b : 'DECIMAL(19,4)'; if (i.b === 'NUMBER' || i.b === 'NUMERIC' || i.b === 'DEC') return `DECIMAL${ps}`; if (/^DOUBLE/.test(i.b)) return d === 'mssql' ? 'FLOAT' : 'DOUBLE'; return i.b + ps;
    case 'date': return 'DATE';
    case 'datetime': return d === 'mssql' ? 'DATETIME' : d === 'oracle' ? 'TIMESTAMP' : 'DATETIME';
    case 'time': return d === 'oracle' ? 'VARCHAR2(8)' : 'TIME';
    case 'bool': return d === 'mssql' ? 'BIT' : d === 'oracle' ? 'NUMBER(1)' : 'BOOLEAN';
    case 'blob': return d === 'mssql' ? 'VARBINARY(MAX)' : 'BLOB';
    case 'long': return d === 'mssql' ? 'VARCHAR(MAX)' : d === 'oracle' ? 'CLOB' : 'TEXT';
    default: if (i.other) return type; { const n = /^N/.test(i.b), l = len || (i.fixed ? '1' : '50'); if (/MAX/i.test(l)) return dialectType('TEXT', d); return i.fixed ? (n && d !== 'mysql' ? 'NCHAR' : 'CHAR') + `(${l})` : (d === 'oracle' ? (n ? 'NVARCHAR2' : 'VARCHAR2') : (n && d === 'mssql' ? 'NVARCHAR' : 'VARCHAR')) + `(${l})`; }
  }
}
/* parents before children; foreign keys that close a cycle are left for ALTER TABLE */
function topo(S){
  const done = new Set(), late = new Set(), order = [], left = S.tables.slice();
  while (left.length){
    let k = left.findIndex(t => t.fks.every(f => eq(f.ref, t.name) || done.has(lc(f.ref)) || !findT(S, f.ref)));
    if (k < 0){ // cycle: take the table with the fewest missing parents, preferring one whose missing key may be NULL
      let best = 1e9; left.forEach((t, i) => { const m = t.fks.filter(f => !eq(f.ref, t.name) && !done.has(lc(f.ref))).length; if (m < best){ best = m; k = i; } });
      left[k].fks.forEach(f => { if (!eq(f.ref, left[k].name) && !done.has(lc(f.ref))) late.add(f); });
    }
    const t = left.splice(k, 1)[0]; done.add(lc(t.name)); order.push(t);
  }
  return {order, late};
}
const cname = s => clean(s).slice(0, 60);
function fkName(t, f){ return f.name || cname('fk_' + (f.rel || `${t.name}_${f.ref}` + (t.fks.filter(x => eq(x.ref, f.ref)).length > 1 ? '_' + f.cols.join('_') : ''))); }
function fkSQL(t, f, d, inline){
  const act = (f.del ? ` ON DELETE ${f.del}` : '') + (f.upd && d !== 'oracle' ? ` ON UPDATE ${f.upd}` : '');
  return `CONSTRAINT ${q(fkName(t, f), d)} FOREIGN KEY (${f.cols.map(c => q(c, d)).join(', ')}) REFERENCES ${q(f.ref, d)}(${f.rcols.map(c => q(c, d)).join(', ')})${act}`;
}
function tableSQL(t, d = 'mssql', skip){
  const L = [], w = Math.min(22, Math.max(...t.cols.map(c => q(c.name, d).length))), pk1 = d === 'sqlite' && t.pk.length === 1 && findC(t, t.pk[0]).ai;
  for (const c of t.cols){
    let s = q(c.name, d).padEnd(w) + ' ' + dialectType(c.type, d);
    if (c.ai) s += d === 'mssql' ? ' IDENTITY(1,1)' : d === 'mysql' ? ' AUTO_INCREMENT' : d === 'oracle' ? ' GENERATED BY DEFAULT AS IDENTITY' : pk1 ? ' PRIMARY KEY AUTOINCREMENT' : '';
    if (c.def != null && c.def !== '') s += ' DEFAULT ' + c.def;
    if (c.nn || has(t.pk, c.name)) s += ' NOT NULL';
    L.push(s);
  }
  if (t.pk.length && !pk1) L.push(`CONSTRAINT ${q(t.pkName || cname('pk_' + t.name), d)} PRIMARY KEY (${t.pk.map(c => q(c, d)).join(', ')})`);
  for (const u of t.uqs) L.push((u.name ? `CONSTRAINT ${q(u.name, d)} ` : '') + `UNIQUE (${u.cols.map(c => q(c, d)).join(', ')})`);
  for (const c of t.checks) L.push((c.name ? `CONSTRAINT ${q(c.name, d)} ` : '') + `CHECK (${c.e})`);
  for (const f of t.fks) if (!skip || !skip.has(f)) L.push(fkSQL(t, f, d));
  return `CREATE TABLE ${q(t.name, d)} (\n  ${L.join(',\n  ')}\n);`;
}
function schemaToSQL(S, d = 'mssql'){
  const {order, late} = topo(S);
  const create = order.map(t => tableSQL(t, d, d === 'sqlite' ? null : late)).join('\n\n');
  const alter = d === 'sqlite' ? '' : order.flatMap(t => t.fks.filter(f => late.has(f)).map(f => `ALTER TABLE ${q(t.name, d)}\n  ADD ${fkSQL(t, f, d)};`)).join('\n\n');
  return {create, alter, text: create + (alter ? '\n\n-- these two tables refer to each other, so this key is added at the end\n' + alter : '')};
}
/* new structure, and the INSERT … statements of the old script whose tables still exist */
/* splits at commas outside quotes and brackets */
function listSplit(s){ const out = []; let d = 0, q = '', cur = ''; for (const c of s){ if (q){ if (c === q) q = ''; } else if (c === "'" || c === '"' || c === '`') q = c; else if (c === '(') d++; else if (c === ')') d--; if (c === ',' && !d && !q){ out.push(cur.trim()); cur = ''; } else cur += c; } out.push(cur.trim()); return out; }
/* which old table and old columns the new ones came from: the same name, else the same reference, else the only one left */
function trace(S, O){
  const T = new Map(), sig = t => t.fks.map(f => lc(f.ref)).sort().join() + '|' + t.cols.length, left = O.tables.filter(o => !findT(S, o.name));
  S.tables.forEach(t => { let o = findT(O, t.name); if (!o){ const k = left.filter(x => t.fks.length && sig(x) === sig(t)); if (k.length === 1) o = k[0]; } if (o && ![...T.values()].includes(o)) T.set(t, o); });
  const cols = new Map();
  for (const [t, o] of T){ const m = {}, used = new Set(), take = (c, x) => { m[lc(c)] = x; used.add(lc(x)); };
    t.cols.forEach(c => { const x = findC(o, c.name); if (x) take(c.name, x.name); });
    t.fks.forEach(f => { const k = o.fks.filter(g => (eq(g.ref, f.ref) || (findT(S, f.ref) && T.get(findT(S, f.ref)) === findT(O, g.ref))) && g.cols.length === f.cols.length && !g.cols.some(c => used.has(lc(c)))); if (k.length && !f.cols.some(c => m[lc(c)])) f.cols.forEach((c, i) => take(c, k[0].cols[i])); });
    const a = t.cols.filter(c => !m[lc(c.name)]), b = o.cols.filter(c => !used.has(lc(c.name))); if (a.length === 1 && b.length === 1 && typeInfo(a[0].type).k === typeInfo(b[0].type).k) take(a[0].name, b[0].name);
    cols.set(t, m); }
  return {T, cols};
}
/* the tables of S written again, with the rows of the old script: they follow renamed, moved, added and removed columns */
function mergeScript(S, d, oldSrc){
  const rows = new Map(); let lost = [];
  try {
    const O = sqlToSchema(oldSrc || '').schema, {T, cols} = trace(S, O), from = new Map([...T].map(([t, o]) => [o, t]));
    const need = t => t.cols.some(c => (c.nn || has(t.pk, c.name)) && !cols.get(t)[lc(c.name)] && c.def == null && !c.ai);
    const bad = new Set(S.tables.filter(t => !T.has(t) || need(t))); for (let ch = true; ch;){ ch = false; S.tables.forEach(t => { if (!bad.has(t) && t.fks.some(f => { const r = findT(S, f.ref); return r && r !== t && bad.has(r) && f.cols.some(c => cols.get(t)[lc(c)]); })){ bad.add(t); ch = true; } }); }
    for (const st of statements(oldSrc || '')){ const p = new P(st, oldSrc); if (!p.w('INSERT')) continue; p.w('INTO'); if (!isName(p.t)) continue; const o = findT(O, p.name()), t = o && from.get(o); if (!t || bad.has(t)){ if (t) lost.push(t.name); continue; }
      const m = cols.get(t), x = /^\s*insert\s+(?:into\s+)?(?:"[^"]*"|\[[^\]]*\]|`[^`]*`|[^\s(]+)\s*(\(([^)]*)\)\s*)?values\s*([\s\S]*?);?\s*$/i.exec(st.text); if (!rows.has(t)) rows.set(t, []);
      if (!x){ rows.get(t).push(st.text + ';'); continue; }
      const given = x[2] ? listSplit(x[2]).map(clean) : o.cols.map(c => c.name), keep = t.cols.filter(c => m[lc(c.name)] && has(given, m[lc(c.name)])), full = keep.length === t.cols.length;
      const V = listSplit(x[3]).filter(Boolean).map(r => { const v = listSplit(r.replace(/^\(/, '').replace(/\)$/, '')); return '(' + keep.map(c => v[given.findIndex(g => eq(g, m[lc(c.name)]))]).join(', ') + ')'; }); if (!keep.length) continue;
      rows.get(t).push(`INSERT INTO ${q(t.name, d)}${full ? '' : ` (${keep.map(c => q(c.name, d)).join(', ')})`} VALUES ${V.join(', ')};`); }
  } catch (e) { lost = []; rows.clear(); }
  const data = topo(S).order.filter(t => rows.has(t) && rows.get(t).length).map(t => rows.get(t).join('\n')).join('\n\n');
  return scriptWith(S, d, data);
}

/* =====================================================================  short text notation of a schema
   EMPLOYEE(Ssn*, Fname, Salary: decimal(10,2), Dno -> DEPARTMENT)      * = primary key, -> = foreign key, ! = NOT NULL, ^ = UNIQUE */
function splitTop(s, sep = ','){ const out = []; let d = 0, cur = ''; for (const c of s){ if ('([{'.includes(c)) d++; if (')]}'.includes(c)) d--; if (d === 0 && sep.includes(c)){ out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map(x => x.trim()).filter(Boolean); }
function textToSchema(src){
  const S = {tables: []}, wait = []; const flat = src.replace(/(--|\/\/).*$/gm, '');
  const re = /([\p{L}\p{N}_#$ ]+?)\s*\(/gu; let i = 0;
  const lineAt = k => flat.slice(0, k).split('\n').length;
  while (i < flat.length){
    if (!flat.slice(i).trim()) break;
    re.lastIndex = i; const m = re.exec(flat); if (!m) throw new DbError('Write each table as NAME(column, column, …)', lineAt(i + (/\S/.exec(flat.slice(i)) || {index: 0}).index));
    const junk = flat.slice(i, m.index).trim(); if (junk && !/^[;,.]+$/.test(junk)) throw new DbError(`"${junk.slice(0, 20)}" was not expected here`, lineAt(i + 1));
    let d = 1, j = m.index + m[0].length; const s = j; while (j < flat.length && d){ if (flat[j] === '(') d++; if (flat[j] === ')') d--; j++; }
    if (d) throw new DbError(`The ")" of ${m[1].trim()} is missing`, lineAt(m.index + 1));
    const t = newTable(clean(m[1])); if (findT(S, t.name)) throw new DbError(`${t.name} is written twice`, lineAt(m.index + 1));
    for (const part of splitTop(flat.slice(s, j - 1))){
      let x = part, fk = null, type = null; const a = /\s*(?:->|→)\s*(.+)$/.exec(x);
      if (a){ x = x.slice(0, a.index); const r = /^([\p{L}\p{N}_#$]+)\s*(?:[.(]\s*([\p{L}\p{N}_#$]+)\s*\)?)?/u.exec(a[1]); if (!r) throw new DbError(`Write the table after -> in "${part}"`, lineAt(s)); fk = {ref: r[1], rcols: r[2] ? [r[2]] : []}; }
      const c = x.indexOf(':'); if (c > 0){ type = x.slice(c + 1).trim(); x = x.slice(0, c); }
      let pk = false, nn = false, uq = false, z = x.trim() + (type ? '' : ''); const tm = type && /[*!^]+$/.exec(type); if (tm){ z += tm[0]; type = type.slice(0, tm.index).trim(); }
      z = z.replace(/\bpk\b/i, () => { pk = true; return ''; }).replace(/[*!^]/g, k => { if (k === '*') pk = true; if (k === '!') nn = true; if (k === '^') uq = true; return ''; }).trim();
      const us = /^_(.+)_$/.exec(z); if (us){ pk = true; z = us[1]; }
      const col = {name: clean(z), type: type ? type.toUpperCase() : null}; if (nn) col.nn = true;
      if (findC(t, col.name)) throw new DbError(`${col.name} is written twice in ${t.name}`, lineAt(s));
      t.cols.push(col); if (pk) t.pk.push(col.name); if (uq) t.uqs.push({cols: [col.name]});
      if (fk) wait.push({t, col, fk, line: lineAt(s)});
    }
    if (!t.cols.length) throw new DbError(`${t.name} has no columns`, lineAt(m.index + 1));
    S.tables.push(t); i = j;
  }
  // several foreign key columns to the same table with a composite key belong together
  for (const w of wait){
    const r = findT(S, w.fk.ref); if (!r) throw new DbError(`${w.t.name}.${w.col.name} points at ${w.fk.ref}, but there is no such table`, w.line);
    if (w.done) continue;
    if (!r.pk.length && !w.fk.rcols.length) throw new DbError(`${r.name} needs a primary key (put * after the column) before ${w.t.name} can point at it`, w.line);
    let g = [w]; if (r.pk.length > 1){ const all = wait.filter(x => x.t === w.t && eq(x.fk.ref, r.name) && !x.done); if (all.length >= r.pk.length) g = all.slice(0, r.pk.length); }
    const rc = g.length > 1 && !g.every(x => x.fk.rcols.length) ? r.pk.slice() : g.map((x, k) => x.fk.rcols[0] || r.pk[k]);
    g.forEach(x => { x.done = true; }); if (g.length < r.pk.length && !g[0].fk.rcols.length) throw new DbError(`${r.name} has a key of ${r.pk.length} columns (${r.pk.join(', ')}): ${w.t.name} needs ${r.pk.length} foreign key columns to point at it`, w.line);
    const f = {cols: g.map(x => x.col.name), ref: r.name, rcols: rc}; resolveFk(f, r, w.t, w.line); w.t.fks.push(f);
  }
  const ty = (t, c, depth = 0) => { if (c.type) return c.type; const f = t.fks.find(k => has(k.cols, c.name)); if (f && depth < 8){ const r = findT(S, f.ref), rc = findC(r, f.rcols[f.cols.findIndex(x => eq(x, c.name))]); if (rc && rc !== c) return ty(r, rc, depth + 1); } return guessType(c.name); };
  S.tables.forEach(t => t.cols.forEach(c => { if (!c.type) c.type = ty(t, c); }));
  return S;
}
function schemaToText(S){
  return S.tables.map(t => `${t.name}(${t.cols.map(c => {
    const f = t.fks.find(k => has(k.cols, c.name));
    return c.name + (has(t.pk, c.name) ? '*' : '') + (c.nn && !has(t.pk, c.name) ? '!' : '') + (t.uqs.some(u => u.cols.length === 1 && eq(u.cols[0], c.name)) ? '^' : '') + ': ' + lc(c.type) + (f ? ` -> ${f.ref}.${f.rcols[f.cols.findIndex(x => eq(x, c.name))]}` : '');
  }).join(', ')})`).join('\n');
}

/* =====================================================================  ERD model
   nodes: {id, t:'ent', name, weak} {id, t:'rel', name, ident} {id, t:'att', of, name, key, uniq, multi, derived, type}
          {id, t:'isa', sup, disjoint, total, disc, map:'both'|'one'|'subs'}
   links: {id, rel, ent, card:'1'|'N', total, role}   and for isa: {id, isa, ent} */
const newErd = () => ({nodes: [], links: []});
const E = {
  node: (D, id) => D.nodes.find(n => n.id === id),
  atts: (D, id) => D.nodes.filter(n => n.t === 'att' && n.of === id),
  links: (D, id) => D.links.filter(l => l.rel === id || l.ent === id || l.isa === id),
  byName: (D, t, name) => D.nodes.find(n => n.t === t && eq(n.name, name)),
  del(D, id){ const kill = new Set([id]); let k; do { k = kill.size; D.nodes.forEach(n => { if (n.t === 'att' && kill.has(n.of)) kill.add(n.id); if (n.t === 'isa' && kill.has(n.sup)) kill.add(n.id); }); } while (kill.size > k); D.nodes = D.nodes.filter(n => !kill.has(n.id)); D.links = D.links.filter(l => !kill.has(l.id) && !kill.has(l.rel) && !kill.has(l.ent) && !kill.has(l.isa)); D.nodes = D.nodes.filter(n => n.t !== 'isa' || D.links.some(l => l.isa === n.id)); }
};
/* "_ID_, Name(First, Last), {Phone}, /Age, Salary: decimal(10,2), Email^" → attribute nodes under `of` */
function addAtts(D, of, text){
  const made = [];
  for (let s of splitTop(text, ',\n;')){
    const a = {id: uid('a'), t: 'att', of, name: ''};
    let kids = null, m;
    if ((m = /^\{(.*)\}(.*)$/s.exec(s))){ a.multi = true; s = m[1] + m[2]; }
    if ((m = /^(?:\/|\[)(.*?)\]?$/s.exec(s))){ a.derived = true; s = m[1]; }
    const c = s.replace(/\([^)]*\)/g, z => ' '.repeat(z.length)).indexOf(':'); if (c > 0){ a.type = s.slice(c + 1).trim().toUpperCase().replace(/[*^]/g, ''); s = s.slice(0, c); }
    s = s.trim(); if ((m = /^_(.+)_$/s.exec(s))){ a.key = true; s = m[1]; }
    if ((m = /^(.*?)\s*\((.*)\)\s*([*^]*)$/s.exec(s))){ kids = m[2]; s = m[1] + m[3]; if (/^_(.+)_$/.test(s)){ a.key = true; s = s.slice(1, -1); } }
    if (/\*/.test(s)) a.key = true; if (/\^/.test(s)) a.uniq = true;
    a.name = s.replace(/[*^]/g, '').trim(); if (!a.name) continue;
    D.nodes.push(a); made.push(a); if (kids) addAtts(D, a.id, kids);
  }
  return made;
}
function attText(D, of){ return E.atts(D, of).map(a => { const k = attText(D, a.id); let s = (a.key ? `_${a.name}_` : a.name) + (k ? `(${k})` : ''); if (a.uniq) s += '^'; if (a.type) s += ': ' + lc(a.type); if (a.derived) s = '/' + s; if (a.multi) s = `{${s}}`; return s; }).join(', '); }
/* text form of an ERD, one item per line */
function textToErd(src){
  const D = newErd(); const ents = {}; const later = [];
  src.split('\n').forEach((raw, i) => {
    const ln = raw.replace(/(\/\/|--).*$/, '').trim(); if (!ln) return; const line = i + 1;
    const m = /^(entity|weak|rel|relationship|ident|identifying|isa)\s+([^:]+?)\s*(?::\s*(.*))?$/i.exec(ln);
    if (!m) throw new DbError('Start the line with entity, weak, rel, ident or isa', line);
    const k = lc(m[1]), name = m[2].trim(), body = m[3] || '';
    if (k === 'entity' || k === 'weak'){ if (ents[lc(name)]) throw new DbError(`${name} is written twice`, line); const n = {id: uid('e'), t: 'ent', name, weak: k === 'weak'}; ents[lc(name)] = n; D.nodes.push(n); if (body) addAtts(D, n.id, body); }
    else later.push({k, name, body, line});
  });
  const ent = (n, line) => { const e = ents[lc(n)]; if (!e) throw new DbError(`There is no entity named "${n}"`, line); return e; };
  for (const {k, name, body, line} of later){
    const semi = splitTop(body, ';');
    if (k === 'isa'){
      const sup = ent(name, line), opt = (semi[1] || '').split(',').map(s => s.trim()).filter(Boolean), low = opt.map(lc);
      const n = {id: uid('i'), t: 'isa', sup: sup.id, disjoint: !low.some(x => /^overlap/.test(x)), total: low.includes('total'), map: low.includes('one table') ? 'one' : low.includes('subclasses only') ? 'subs' : 'both'};
      const d = opt.find((x, j) => !/^(overlap\w*|total|partial|disjoint|one table|subclasses only|both)$/.test(low[j])); if (d) n.disc = d;
      D.nodes.push(n); const subs = splitTop(semi[0] || ''); if (!subs.length) throw new DbError('Write the subclasses after the :', line); subs.forEach(s => D.links.push({id: uid('l'), isa: n.id, ent: ent(s, line).id}));
    } else {
      const n = {id: uid('r'), t: 'rel', name, ident: /^ident/.test(k)}; D.nodes.push(n);
      const parts = splitTop(semi[0] || ''); if (parts.length < 2) throw new DbError(`${name} needs two entities: rel ${name}: A N, B 1`, line);
      for (const s of parts){
        const m = /^(.+?)\s+(1|N|M)(\s+total|\s+partial)?(?:\s+as\s+(.+))?$/i.exec(s); if (!m) throw new DbError(`Write "${s}" as ENTITY 1 or ENTITY N total`, line);
        const l = {id: uid('l'), rel: n.id, ent: ent(m[1].trim(), line).id, card: m[2] === '1' ? '1' : 'N', total: /total/i.test(m[3] || '')}; if (m[4]) l.role = m[4].trim(); D.links.push(l);
      }
      if (semi[1]) addAtts(D, n.id, semi[1]);
    }
  }
  return D;
}
function erdToText(D){
  const L = [], nm = id => (E.node(D, id) || {name: '?'}).name;
  for (const n of D.nodes) if (n.t === 'ent'){ const a = attText(D, n.id); L.push(`${n.weak ? 'weak' : 'entity'} ${n.name}${a ? ': ' + a : ''}`); }
  for (const n of D.nodes) if (n.t === 'rel'){ const a = attText(D, n.id); L.push(`${n.ident ? 'ident' : 'rel'} ${n.name}: ${D.links.filter(l => l.rel === n.id).map(l => `${nm(l.ent)} ${l.card}${l.total ? ' total' : ''}${l.role ? ' as ' + l.role : ''}`).join(', ')}${a ? '; ' + a : ''}`); }
  for (const n of D.nodes) if (n.t === 'isa') L.push(`isa ${nm(n.sup)}: ${D.links.filter(l => l.isa === n.id).map(l => nm(l.ent)).join(', ')}; ${n.disjoint ? 'disjoint' : 'overlap'}, ${n.total ? 'total' : 'partial'}${n.disc ? ', ' + n.disc : ''}${n.map === 'one' ? ', one table' : n.map === 'subs' ? ', subclasses only' : ''}`);
  return L.join('\n');
}
/* what is missing or doubtful in the drawing */
function checkErd(D){
  const out = [], bad = (id, m) => out.push({id, lv: 'err', m}), warn = (id, m) => out.push({id, lv: 'warn', m});
  const seen = {}; const subs = new Set(D.links.filter(l => l.isa).map(l => l.ent));
  for (const n of D.nodes){
    if (n.t !== 'isa' && !String(n.name || '').trim()) bad(n.id, 'This shape has no name.');
    if (n.t === 'ent'){
      if (seen[lc(n.name)]) bad(n.id, `Two entities are named ${n.name}.`); seen[lc(n.name)] = 1;
      const A = E.atts(D, n.id), key = A.some(a => a.key), L = D.links.filter(l => l.ent === n.id && l.rel);
      const id = L.filter(l => (E.node(D, l.rel) || {}).ident);
      if (n.weak){ if (!id.length) bad(n.id, `Weak entity ${n.name} needs an identifying relationship (double diamond) to its owner.`); if (!key) warn(n.id, `Weak entity ${n.name} has no partial key.`); if (id.length && id.some(l => !l.total)) warn(n.id, `${n.name} should have total participation (double line) in its identifying relationship.`); }
      else if (!key && !subs.has(n.id)) warn(n.id, `${n.name} has no key attribute.`);
      if (!L.length && !subs.has(n.id) && !D.nodes.some(x => x.t === 'isa' && x.sup === n.id) && D.nodes.filter(x => x.t === 'ent').length > 1) warn(n.id, `${n.name} is not connected to anything.`);
      const nm = {}; A.forEach(a => { if (nm[lc(a.name)]) bad(a.id, `${n.name} has two attributes named ${a.name}.`); nm[lc(a.name)] = 1; });
    }
    if (n.t === 'rel'){ const L = D.links.filter(l => l.rel === n.id); if (L.length < 2) bad(n.id, `${n.name} connects ${L.length} ${L.length === 1 ? 'entity' : 'entities'}: a relationship needs at least two.`);
      if (n.ident && !L.some(l => (E.node(D, l.ent) || {}).weak)) warn(n.id, `${n.name} is an identifying relationship, but none of its entities is weak.`); }
    if (n.t === 'att' && n.derived && n.key) warn(n.id, `${n.name} is derived and is also a key.`);
  }
  return out;
}

/* =====================================================================  ERD → schema (the 7 steps)  */
function erdToSchema(D, opt = {}){
  const lab = opt.rules === 'lab', S = {tables: []}, steps = [], notes = [], T = {}; // T[entId] = table
  const say = (n, title, text, tb) => steps.push({n, title, text, tables: tb.filter(Boolean).map(t => t.name)});
  const nm = n => clean(n.name || (n.t === 'ent' ? 'Entity' : 'Rel'));
  const tname = base => { let s = base, k = 2; while (findT(S, s)) s = base + '_' + k++; return s; };
  const leaves = a => { const k = E.atts(D, a.id).filter(x => !x.derived); return k.length ? k.flatMap(x => leaves(x).map(y => Object.assign({}, y, {key: y.key || a.key, uniq: y.uniq || a.uniq, par: a}))) : [a]; };
  const add = (t, name, type, o = {}) => { let s = clean(name), k = 2; if (findC(t, s) && o.pre) s = clean(o.pre + '_' + s); const b = s; while (findC(t, s)) s = b + '_' + k++; const c = {name: s, type}; if (o.nn) c.nn = true; t.cols.push(c); return s; };
  const addSimple = (t, owner, o = {}) => { // simple + composite attributes; returns key column names
    const keys = [], U = {};
    for (const a of E.atts(D, owner.id)){
      if (a.derived){ notes.push(`${a.name} is derived: it is computed in a query, not stored.`); continue; }
      if (a.multi) continue;
      for (const l of leaves(a)){ const c = add(t, l.name, l.type || guessType(l.name), {pre: l.par ? l.par.name : owner.name}); if (l.key) keys.push(c); else if (l.uniq) (U[a.id] = U[a.id] || []).push(c); }
    }
    Object.values(U).forEach(cols => t.uqs.push({cols}));
    return keys;
  };
  const generic = /^(id|no|num|number|code|name|title|key|cd|serial)$/i;
  // copies the primary key of `par` into t as a foreign key
  const addFk = (t, par, o = {}) => {
    const cols = par.pk.map(c => { const pc = findC(par, c); let n = o.role ? `${o.role}_${c}` : generic.test(c) ? `${par.name}_${c}` : c; if (findC(t, n)) n = `${par.name}_${c}`; return add(t, n, pc.type, {nn: o.nn}); });
    const f = {cols, ref: par.name, rcols: par.pk.slice()}; if (o.rel) f.rel = clean(o.rel); if (o.del) f.del = o.del; t.fks.push(f);
    if (o.uq) t.uqs.push({cols: cols.slice()});
    return cols;
  };
  const ents = D.nodes.filter(n => n.t === 'ent'), isas = D.nodes.filter(n => n.t === 'isa' && E.node(D, n.sup));
  const relLinks = r => D.links.filter(l => l.rel === r.id && E.node(D, l.ent));
  const subOf = {}; isas.forEach(i => D.links.filter(l => l.isa === i.id).forEach(l => { if (l.ent !== i.sup) (subOf[l.ent] = subOf[l.ent] || []).push(i); }));
  const rels = D.nodes.filter(n => n.t === 'rel'), usedRel = new Set();
  const inRel = id => D.links.some(l => l.ent === id && l.rel);

  /* 1 regular entities */
  const strong = ents.filter(e => !e.weak && !subOf[e.id]); const s1 = [];
  for (const e of strong){
    const t = newTable(tname(nm(e))); S.tables.push(t); T[e.id] = t;
    t.pk = addSimple(t, e); s1.push(t);
    if (!t.pk.length){ const k = clean(e.name) + '_ID'; t.cols.unshift({name: k, type: 'INT'}); t.pk = [k]; notes.push(`${e.name} has no key attribute, so ${k} was added as its primary key.`); }
  }
  if (s1.length) say(1, 'Regular entities', `Each strong entity becomes a table with its simple attributes (a composite attribute gives its parts). The key attribute becomes the primary key.`, s1);

  /* specialization */
  const mapIsa = i => {
    const sup = T[i.sup], subs = D.links.filter(l => l.isa === i.id && l.ent !== i.sup).map(l => E.node(D, l.ent)), supE = E.node(D, i.sup), made = [];
    let how = i.map || 'both';
    if (how === 'subs' && (inRel(i.sup) || E.atts(D, i.sup).some(a => a.multi) || !i.total || subs.some(s => T[s.id]))){ how = 'both'; notes.push(`${supE.name}: "subclasses only" needs a total specialization, and a superclass with no relationships or multivalued attributes of its own. Superclass and subclass tables were used instead.`); }
    if (how === 'one'){
      for (const s of subs){ const k = addSimple(sup, s); k.forEach(c => sup.uqs.push({cols: [c]})); T[s.id] = sup; if (!i.disjoint) add(sup, 'Is_' + nm(s), 'BIT'); }
      if (i.disjoint && !findC(sup, i.disc || supE.name + '_type')){ const c = add(sup, i.disc || supE.name + '_type', 'VARCHAR(30)', {nn: i.total}); sup.checks.push({e: `${c} IN (${subs.map(s => `'${s.name.replace(/'/g, "''")}'`).join(', ')})`}); }
      say(8, 'Specialization: one table', `${supE.name} and its subclasses share one table. ${i.disjoint ? 'A type column says which subclass each row is' : 'One flag per subclass, because a row can be in several'}; the attributes of the other subclasses stay NULL.`, [sup]);
    } else if (how === 'subs'){
      for (const s of subs){ const t = newTable(tname(nm(s))); t.cols = JSON.parse(JSON.stringify(sup.cols)); t.pk = sup.pk.slice(); t.uqs = JSON.parse(JSON.stringify(sup.uqs)); addSimple(t, s).forEach(c => t.uqs.push({cols: [c]})); S.tables.push(t); T[s.id] = t; made.push(t); }
      S.tables.splice(S.tables.indexOf(sup), 1); T[i.sup] = made[0];
      say(8, 'Specialization: subclasses only', `Each subclass gets a table with the attributes of ${supE.name} and its own. All of them together = the UNION of the subclass tables.`, made);
    } else {
      for (const s of subs){ if (T[s.id]){ addFk(T[s.id], sup, {uq: true, nn: true, del: 'CASCADE'}); continue; }
        const t = newTable(tname(nm(s))); const k = sup.pk.map(c => add(t, c, findC(sup, c).type)); t.pk = k; t.fks.push({cols: k.slice(), ref: sup.name, rcols: sup.pk.slice(), del: 'CASCADE'}); addSimple(t, s).forEach(c => t.uqs.push({cols: [c]})); S.tables.push(t); T[s.id] = t; made.push(t); }
      if (i.disc && !findC(sup, i.disc)) add(sup, i.disc, 'VARCHAR(30)', {nn: i.total && i.disjoint});
      say(8, 'Specialization: superclass and subclasses', `${supE.name} keeps the shared attributes. Each subclass table has only its own attributes, and its primary key is also a foreign key to ${supE.name}.`, [sup, ...made]);
    }
  };
  const doneIsa = new Set(); const isaPass = () => { let go = true; while (go){ go = false; for (const i of isas) if (!doneIsa.has(i.id) && T[i.sup]){ doneIsa.add(i.id); mapIsa(i); go = true; } } };
  isaPass();

  /* 2 weak entities (an owner can itself be weak) */
  let weak = ents.filter(e => e.weak && !T[e.id]), go = true; const s2 = [];
  while (weak.length && go){
    go = false;
    for (const e of weak.slice()){
      const own = rels.filter(r => r.ident && !usedRel.has(r.id) && relLinks(r).some(l => l.ent === e.id));
      const owners = own.map(r => ({r, l: relLinks(r).filter(l => l.ent !== e.id), me: relLinks(r).find(l => l.ent === e.id)})).filter(x => x.l.length);
      if (!owners.length || !owners.every(x => x.l.every(l => T[l.ent]))) continue;
      const t = newTable(tname(nm(e))); let one = true;
      for (const x of owners){ for (const l of x.l) t.pk.push(...addFk(t, T[l.ent], {rel: x.l.length === 1 ? x.r.name : null, del: 'CASCADE', role: l.role})); if (x.me.card !== '1') one = false; }
      const pk2 = addSimple(t, e); owners.forEach(x => { addSimple(t, x.r); usedRel.add(x.r.id); });
      if (!pk2.length && !one){ t.cols.push({name: 'Seq_no', type: 'INT'}); pk2.push('Seq_no'); notes.push(`${e.name} has no partial key, so Seq_no was added to tell the rows of one owner apart.`); }
      t.pk.push(...pk2); S.tables.push(t); T[e.id] = t; s2.push(t); weak.splice(weak.indexOf(e), 1); go = true;
    }
    isaPass();
  }
  for (const e of weak){ const t = newTable(tname(nm(e))); t.pk = addSimple(t, e); if (!t.pk.length){ const k = clean(e.name) + '_ID'; t.cols.unshift({name: k, type: 'INT'}); t.pk = [k]; } S.tables.push(t); T[e.id] = t; notes.push(`${e.name} is weak but has no identifying relationship to an owner, so it was mapped like a regular entity.`); }
  isaPass();
  for (const e of ents) if (!T[e.id]){ const t = newTable(tname(nm(e))); t.pk = addSimple(t, e); if (!t.pk.length){ t.cols.unshift({name: clean(e.name) + '_ID', type: 'INT'}); t.pk = [t.cols[0].name]; } S.tables.push(t); T[e.id] = t; }
  if (s2.length) say(2, 'Weak entities', `The weak entity gets a table that includes the owner's primary key as a foreign key. Its primary key = the owner's key + the partial key.`, s2);

  const bin = rels.filter(r => !usedRel.has(r.id) && relLinks(r).length === 2), many = rels.filter(r => !usedRel.has(r.id) && relLinks(r).length > 2);
  rels.filter(r => !usedRel.has(r.id) && relLinks(r).length < 2).forEach(r => notes.push(`${r.name} connects fewer than two entities, so it was skipped.`));
  const isOwnTable = {}; const relAtts = (t, r) => { const k = addSimple(t, r); return k; };

  /* 3 binary 1:1 */
  for (const r of bin){
    const [a, b] = relLinks(r); if (a.card !== '1' || b.card !== '1') continue;
    let A = T[a.ent], B = T[b.ent];
    const name = r.name;
    if (lab && a.total && b.total && A !== B && !subOf[a.ent] && !subOf[b.ent] && !A.fks.length && !B.fks.length && !S.tables.some(t => t.fks.some(f => eq(f.ref, B.name)))){
      const map = {}; for (const c of B.cols) map[lc(c.name)] = add(A, c.name, c.type, {pre: B.name, nn: true}); A.uqs.push({cols: B.pk.map(c => map[lc(c)])}); relAtts(A, r);
      const oldN = A.name; S.tables.splice(S.tables.indexOf(B), 1); for (const k in T) if (T[k] === B) T[k] = A; A.name = tname(oldN + '_' + B.name); S.tables.forEach(t => t.fks.forEach(f => { if (f.ref === oldN) f.ref = A.name; }));
      say(3, `1:1 ${name} (total : total)`, `Both sides must take part, so the two entities become one table. The key of either one can be the primary key.`, [A]); continue;
    }
    if (lab && !a.total && !b.total && A !== B){
      const t = newTable(tname(clean(name))); const k = addFk(t, A, {nn: true, role: a.role}); const k2 = addFk(t, B, {nn: true, uq: true, role: b.role}); t.pk = k; relAtts(t, r); S.tables.push(t); isOwnTable[r.id] = t; void k2;
      say(3, `1:1 ${name} (partial : partial)`, `Neither side has to take part, so a new table holds both keys (no NULLs). Either foreign key can be its primary key.`, [t]); continue;
    }
    let me = b, ot = a; if (a.total && !b.total){ me = a; ot = b; } // the total side takes the foreign key
    const t = T[me.ent], o = T[ot.ent]; addFk(t, o, {uq: true, nn: me.total, rel: name, role: ot.role || (t === o ? clean(name) : null)}); relAtts(t, r);
    say(3, `1:1 ${name}`, `${o.name}'s primary key goes into ${t.name}${me.total ? ' (the side with total participation, so it is never NULL)' : ''} as a foreign key, and it is UNIQUE because each can appear once.`, [t]);
  }
  /* 4 binary 1:N */
  for (const r of bin){
    const L = relLinks(r); if (L.filter(l => l.card === '1').length !== 1) continue;
    const n = L.find(l => l.card !== '1'), o = L.find(l => l.card === '1'), t = T[n.ent], p = T[o.ent];
    if (lab && !n.total && t !== p){
      const x = newTable(tname(clean(r.name))); const k = addFk(x, t, {nn: true, role: n.role}); addFk(x, p, {nn: true, role: o.role}); x.pk = k; relAtts(x, r); S.tables.push(x); isOwnTable[r.id] = x;
      say(4, `1:N ${r.name} (N side is partial)`, `Some rows of ${t.name} have no ${p.name}, so a new table is used instead of a NULL foreign key. Its primary key is the key of the N side.`, [x]); continue;
    }
    addFk(t, p, {nn: n.total && T[n.ent] === t && !(subOf[n.ent] && subOf[n.ent].some(i => i.map === 'one')), rel: r.name, role: o.role || (t === p ? clean(r.name) : null)}); relAtts(t, r);
    say(4, `1:N ${r.name}${t === p ? ' (unary)' : ''}`, `${p.name}'s primary key goes into the N side, ${t.name}, as a foreign key${n.total ? ', NOT NULL because the participation is total' : ' that can be NULL'}. Attributes of the relationship go with it.`, [t]);
  }
  /* 5 binary M:N */
  for (const r of bin){
    const L = relLinks(r); if (L.some(l => l.card === '1')) continue;
    const t = newTable(tname(findT(S, clean(r.name)) ? T[L[0].ent].name + '_' + T[L[1].ent].name : clean(r.name)));
    for (const l of L) t.pk.push(...addFk(t, T[l.ent], {role: l.role, nn: true})); t.pk.push(...relAtts(t, r)); S.tables.push(t); isOwnTable[r.id] = t;
    say(5, `M:N ${r.name}`, `A new table holds the two primary keys as foreign keys. Together they are its primary key${E.atts(D, r.id).length ? ', and the attributes of the relationship go in it' : ''}.`, [t]);
  }
  /* 6 multivalued attributes */
  const mv = (owner, t) => { for (const a of E.atts(D, owner.id)) if (a.multi && !a.derived && t){
    const x = newTable(tname(clean(owner.name) + '_' + clean(a.name))); const k = addFk(x, t, {del: 'CASCADE'}); x.fks[0].mv = true; x.pk = k.slice(); for (const l of leaves(a)) x.pk.push(add(x, l.name, l.type || guessType(l.name), {pre: a.name})); S.tables.push(x);
    say(6, `Multivalued ${a.name}`, `One row per value: a new table with ${t.name}'s primary key as a foreign key. Its primary key is the key + the value.`, [x]);
  } };
  ents.forEach(e => mv(e, T[e.id]));
  /* 7 n-ary */
  for (const r of many){
    const L = relLinks(r), t = newTable(tname(clean(r.name))), one = [], n = [];
    for (const l of L) (l.card === '1' ? one : n).push(addFk(t, T[l.ent], {role: l.role, nn: true}));
    t.pk = (n.length ? n : one.slice(0, 1)).flat(); t.pk.push(...relAtts(t, r)); S.tables.push(t); isOwnTable[r.id] = t;
    say(7, `${L.length}-ary ${r.name}`, `A new table with ${L.length} foreign keys, one per entity.${one.length && n.length ? ' The sides marked 1 are not in the primary key.' : ' Together they are its primary key.'}`, [t]);
  }
  rels.forEach(r => mv(r, isOwnTable[r.id]));
  S.tables.forEach(t => { t.fks.forEach(f => { if (!findT(S, f.ref)) f.ref = (S.tables.find(x => x.pk.length === f.rcols.length && f.rcols.every(c => findC(x, c))) || {name: f.ref}).name; }); });
  steps.sort((a, b) => a.n - b.n);
  return {schema: S, steps, notes: [...new Set(notes)]};
}

/* =====================================================================  schema → ERD  */
const same = (a, b) => a.length === b.length && a.every(x => has(b, x));
const VERB = [[/^(mgr|manager|managed)/, 'MANAGES'], [/^(super|supervisor)/, 'SUPERVISES'], [/^(head|chair)/, 'HEADS'], [/^(owner|own)/, 'OWNS'], [/^(parent)/, 'PARENT_OF'], [/^(lead|leader)/, 'LEADS']];
function schemaToErd(S, old){
  const D = newErd(), notes = [], kind = {}, ent = {}, names = new Set();
  const isUq = (t, cols) => same(t.pk, cols) || t.uqs.some(u => same(u.cols, cols));
  const refd = t => S.tables.some(x => x !== t && x.fks.some(f => eq(f.ref, t.name)));
  for (const t of S.tables){
    const inPk = f => f.cols.every(c => has(t.pk, c)), F = t.fks.filter(f => inPk(f) && findT(S, f.ref)), cov = [...new Set(F.flatMap(f => f.cols.map(lc)))], rest = t.pk.filter(c => !cov.includes(lc(c))), other = t.cols.filter(c => !has(t.pk, c.name));
    const plain = other.filter(c => !t.fks.some(f => has(f.cols, c.name))), of = t.fks.filter(f => !F.includes(f));
    if (!t.pk.length || !F.length) kind[t.name] = 'ent';
    else if (F.length >= 2 && !refd(t) && of.length === 0) kind[t.name] = 'mn';
    else if (F.length === 1 && !rest.length) kind[t.name] = !plain.length && of.length === 1 && !refd(t) && !eq(F[0].ref, of[0].ref) ? 'one' : 'sub';
    else if (F.length === 1 && rest.length === 1 && !other.length && !refd(t)) kind[t.name] = 'mv';
    else kind[t.name] = 'weak';
  }
  const isFkCol = (t, c) => t.fks.some(f => has(f.cols, c));
  const relName = (t, f, p) => {
    let n = f.rel || (f.name && !/^(fk|sys|constraint)?_*$/i.test(f.name) ? f.name.replace(/^fk_+/i, '').replace(/_+fk$/i, '') : ''); const k = lc(n).replace(/[^a-z0-9]/g, ''), a = lc(t.name).replace(/[^a-z0-9]/g, ''), b = lc(p.name).replace(/[^a-z0-9]/g, '');
    if (!f.rel && (/^SYS/i.test(n) || k.includes(b) || k === a || f.cols.some(c => eq(clean(c), n)))) n = '';
    if (!n){ const c = lc(f.cols[0]); const v = VERB.find(x => x[0].test(c)); n = v ? v[1] : eq(t.name, p.name) ? 'RELATED_TO' : 'HAS'; }
    let s = n, i = 2; if (n === 'HAS' && names.has('has')) s = n = `${p.name}_${t.name}`; while (names.has(lc(s))) s = n + '_' + i++; names.add(lc(s)); return s;
  };
  const A = (of, c, o = {}) => D.nodes.push(Object.assign({id: uid('a'), t: 'att', of, name: c.name, type: c.type}, o));
  for (const t of S.tables) if (['ent', 'weak', 'sub'].includes(kind[t.name])){
    const n = {id: uid('e'), t: 'ent', name: t.name, weak: kind[t.name] === 'weak'}; D.nodes.push(n); ent[t.name] = n;
    for (const c of t.cols) if (!isFkCol(t, c.name)) A(n.id, c, has(t.pk, c.name) ? {key: true} : t.uqs.some(u => u.cols.length === 1 && eq(u.cols[0], c.name)) ? {uniq: true} : {});
  }
  const rel = (name, ident) => { const n = {id: uid('r'), t: 'rel', name, ident: !!ident}; D.nodes.push(n); return n; };
  const link = (r, e, card, total, role) => { const l = {id: uid('l'), rel: r.id, ent: e.id, card, total: !!total}; if (role) l.role = role; D.links.push(l); };
  const home = (n, d = 0) => ent[n] || (d < 5 && null);
  const isa = {};
  for (const t of S.tables){
    const k = kind[t.name], n = ent[t.name], isIn = f => f.cols.every(c => has(t.pk, c));
    if (k === 'sub'){ const f = t.fks.find(isIn), p = ent[f.ref]; if (p && p !== n){ let i = isa[f.ref]; if (!i){ i = isa[f.ref] = {id: uid('i'), t: 'isa', sup: p.id, disjoint: true, total: false, map: 'both'}; D.nodes.push(i); } D.links.push({id: uid('l'), isa: i.id, ent: n.id}); f._d = 1; if (!E.atts(D, n.id).length) notes.push(`${t.name} shares its key with ${f.ref}: it was read as a subclass.`); } }
    if (k === 'mn'){
      const F = t.fks, r = rel(t.name), seen = {}; names.add(lc(t.name)); F.forEach(f => { const e = home(f.ref); if (!e) return; const selfy = F.filter(x => eq(x.ref, f.ref)).length > 1; link(r, e, 'N', false, selfy ? f.cols[0] : ''); seen[f.ref] = 1; });
      for (const c of t.cols) if (!isFkCol(t, c.name)) A(r.id, c, has(t.pk, c.name) ? {key: true} : {});
    }
    if (k === 'one'){ const f1 = t.fks.find(isIn), f2 = t.fks.find(f => f !== f1), a = home(f1.ref), b = home(f2.ref); if (a && b){ const r = rel(t.name); names.add(lc(t.name)); link(r, a, isUq(t, f2.cols) ? '1' : 'N', false); link(r, b, '1', false); } }
    if (k === 'mv'){ const f = t.fks.find(isIn), e = home(f.ref); const c = t.cols.find(x => !has(f.cols, x.name)); if (e){ A(e.id, {name: c.name, type: c.type}, {multi: true}); } }
    if (n) for (const f of t.fks){
      if (f._d){ delete f._d; continue; } const p = findT(S, f.ref), e = p && home(p.name); if (!e) continue;
      const own = k === 'weak' && isIn(f), r = rel(relName(t, f, p), own), nn = f.cols.every(c => { const x = findC(t, c); return x.nn || has(t.pk, c); });
      const self = e === n; link(r, e, '1', false, self ? 'parent' : ''); link(r, n, isUq(t, f.cols) ? '1' : 'N', nn && !self || own, self ? 'child' : '');
    }
  }
  S.tables.forEach(t => t.fks.forEach(f => delete f._d));
  if (D.nodes.some(n => n.t === 'ent')) notes.push('Tables do not say everything an ERD does: composite and derived attributes, and total participation on the 1 side, cannot be read back from them. Add them if you need them.');
  layoutErd(D); if (old) keepPlaces(D, old);
  return {erd: D, notes, kind};
}
/* shapes that were already on the page stay where they were */
function keepPlaces(D, old){
  const key = (X, n) => n.t === 'att' ? 'a:' + key(X, E.node(X, n.of) || {t: '?'}) + '.' + lc(n.name) : n.t === 'isa' ? 'i:' + lc((E.node(X, n.sup) || {name: ''}).name) : n.t + ':' + lc(n.name);
  const m = {}; old.nodes.forEach(n => { if (isFinite(n.x)) m[key(old, n)] = n; });
  const main = D.nodes.filter(n => n.t !== 'att'), hit = main.filter(n => m[key(D, n)]);
  if (hit.length < main.length * .999) return false;
  for (const n of D.nodes){ const o = m[key(D, n)]; if (o){ n.x = o.x; n.y = o.y; } else if (n.t === 'att'){ const p = E.node(D, n.of); n.x = p.x + 110; n.y = p.y - 70; } }
  return true;
}

/* =====================================================================  layout  */
const textW = (s, f = 8.2) => Math.max(1, String(s || '').length) * f;
function sizeOf(n){
  if (n.t === 'ent') return {w: Math.max(104, textW(n.name, 9.4) + 30), h: 46};
  if (n.t === 'rel') return {w: Math.max(124, textW(n.name, 8.6) * 1.35 + 44), h: 66};
  if (n.t === 'isa') return {w: 36, h: 36};
  return {w: Math.max(66, textW(n.name, 7.7) + 28), h: 34};
}
/* do the lines P–Q and A–B cross outside the box (size z) at Q? */
function meets(P, Q, A, B, z){ const d = (Q.x - P.x) * (B.y - A.y) - (Q.y - P.y) * (B.x - A.x); if (Math.abs(d) < 1e-9) return false; const t = ((A.x - P.x) * (B.y - A.y) - (A.y - P.y) * (B.x - A.x)) / d, u = ((A.x - P.x) * (Q.y - P.y) - (A.y - P.y) * (Q.x - P.x)) / d; if (t < 0 || t > 1 || u < 0 || u > 1) return false; const x = P.x + t * (Q.x - P.x), y = P.y + t * (Q.y - P.y); return Math.abs(x - Q.x) > z.w / 2 + 3 || Math.abs(y - Q.y) > z.h / 2 + 3; }
/* does the line A–B pass through the ellipse of size s at c? */
function cross(c, s, A, B){ const w = s.w / 2 + 6, h = s.h / 2 + 5; return segDist(0, 0, {x: (A.x - c.x) / w, y: (A.y - c.y) / h}, {x: (B.x - c.x) / w, y: (B.y - c.y) / h}) < 1; }
function placeAtts(D, only){
  // every line of the drawing with the place of its 1 / N label
  const segs = []; D.links.forEach(l => { const a = E.node(D, l.ent), b = E.node(D, l.rel || l.isa); if (!a || !b) return; const z = sizeOf(a), d = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, twin = l.rel && D.links.filter(x => x.rel === l.rel && x.ent === l.ent), o = twin && twin.length > 1 ? (twin.indexOf(l) ? 1 : -1) * 26 : 0, A = {x: a.x - uy * o, y: a.y + ux * o}, B = {x: b.x - uy * o, y: b.y + ux * o}, t = Math.min(z.w / 2 / (Math.abs(ux) || 1e-9), z.h / 2 / (Math.abs(uy) || 1e-9)) + 24; segs.push([A, B, {x: A.x + ux * t, y: A.y + uy * t}]); });
  D.nodes.forEach(n => { const s = n.t === 'isa' && E.node(D, n.sup); if (s) segs.push([n, s, n]); });
  for (const p of D.nodes) if (p.t !== 'att' && p.t !== 'isa' && (!only || only === p.id)){
    const A = E.atts(D, p.id); if (!A.length) continue;
    const sz = sizeOf(p), dirs = [];
    D.links.forEach(l => { const o = l.rel === p.id ? l.ent : l.ent === p.id ? (l.rel || l.isa) : null, n = o && E.node(D, o); if (n) dirs.push(Math.atan2(n.y - p.y, n.x - p.x)); });
    D.nodes.forEach(n => { if (n.t === 'isa' && n.sup === p.id) dirs.push(Math.atan2(n.y - p.y, n.x - p.x)); });
    // free angles, widest gap first
    const N = 48, cand = [];
    for (let ring = 0; ring < 4; ring++) for (let i = 0; i < N; i++){
      const th = -Math.PI / 2 + i * 2 * Math.PI / N, rx = sz.w / 2 + 74 + ring * 104, ry = 78 + ring * 48;
      const x = p.x + rx * Math.cos(th), y = p.y + ry * Math.sin(th), an = Math.atan2(y - p.y, x - p.x);
      let near = Math.PI; dirs.forEach(d => { let k = Math.abs(an - d) % (2 * Math.PI); if (k > Math.PI) k = 2 * Math.PI - k; near = Math.min(near, k); });
      cand.push({x, y, near, ring});
    }
    const put = [];
    const others = D.nodes.filter(n => n.t !== 'att' || (n.t === 'att' && n._ok));
    for (const a of A){
      const s = sizeOf(a), k = E.atts(D, a.id).length; let best = null, bs = Infinity;
      for (const c of cand){
        let cost = c.ring * 60 + (c.near < .32 ? (0.32 - c.near) * 900 : 0);
        for (const o of put.concat(others)){ const z = sizeOf(o), ox = (s.w + z.w) / 2 + 8 - Math.abs(c.x - o.x), oy = (s.h + z.h) / 2 + 7 - Math.abs(c.y - o.y); if (ox > 0 && oy > 0) cost += 400 + Math.min(ox, oy) * 12; }
        for (const g of segs){ if (cross(c, s, g[0], g[1])) cost += 260; if (Math.abs(g[2].x - c.x) < s.w / 2 + 11 && Math.abs(g[2].y - c.y) < s.h / 2 + 11) cost += 160; }
        // the line to its parent should not run through other shapes or lines
        for (const o of put.concat(others)) if (o !== p && cross(o, sizeOf(o), c, p)) cost += 130;
        for (const g of segs) if (g[0].id !== p.id && meets(c, p, g[0], g[1], sz)) cost += 70;
        if (k) cost -= Math.abs(c.x - p.x) * .1;
        if (cost < bs - 1e-6){ bs = cost; best = c; }
      }
      a.x = Math.round(best.x); a.y = Math.round(best.y); a._ok = 1; put.push(a);
      const K = E.atts(D, a.id); if (K.length){
        const sx = a.x >= p.x ? 1 : -1, up = Math.abs(a.x - p.x) < 60; let y0 = a.y - (K.length - 1) * 20;
        K.forEach((c, i) => { const z = sizeOf(c); if (up){ const sy = a.y < p.y ? -1 : 1; c.x = Math.round(a.x + (i - (K.length - 1) / 2) * 98); c.y = Math.round(a.y + sy * 54); } else { c.x = Math.round(a.x + sx * (s.w / 2 + 34 + z.w / 2)); c.y = Math.round(y0 + i * 40); } c._ok = 1; put.push(c); });
      }
    }
  }
  D.nodes.forEach(n => { delete n._ok; });
}
function segDist(px, py, a, b){ const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1; let t = ((px - a.x) * dx + (py - a.y) * dy) / L; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - a.x - t * dx, py - a.y - t * dy); }
function crossings(M, ed){ let c = 0; const s = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  for (let i = 0; i < ed.length; i++) for (let j = i + 1; j < ed.length; j++){ const [a, b] = ed[i], [p, r] = ed[j]; if (a === p || a === r || b === p || b === r) continue; if (s(a, b, p) * s(a, b, r) < 0 && s(p, r, a) * s(p, r, b) < 0) c++; } return c; }
/* force layout of entities, relationships and specializations; the attributes are then fitted in the free space */
function layoutErd(D){
  const M = D.nodes.filter(n => n.t !== 'att'); if (!M.length) return D;
  const ed = []; D.links.forEach(l => { const a = E.node(D, l.ent), b = E.node(D, l.rel || l.isa); if (a && b) ed.push([a, b]); }); D.nodes.forEach(n => { if (n.t === 'isa'){ const s = E.node(D, n.sup); if (s) ed.push([s, n]); } });
  const rad = new Map(M.map(n => { const k = E.atts(D, n.id), z = k.reduce((s, a) => s + 1 + E.atts(D, a.id).length * .8, 0); return [n, n.t === 'isa' ? 30 : 60 + Math.min(150, z * (n.t === 'ent' ? 13 : 10)) + (z ? 26 : 0)]; }));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; let best = null, bs = Infinity;
  for (let run = 0; run < 10; run++){
    M.forEach((n, i) => { const a = i / M.length * 2 * Math.PI + rnd() * .8, r = 120 + M.length * 26 * (0.5 + rnd()); n.x = Math.cos(a) * r * 1.3; n.y = Math.sin(a) * r; });
    for (let it = 0; it < 420; it++){
      const k = 1 - it / 420, F = new Map(M.map(n => [n, [0, 0]]));
      for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++){ const a = M[i], b = M[j]; let dx = b.x - a.x, dy = (b.y - a.y) * 1.25; const d = Math.hypot(dx, dy) || 1, want = rad.get(a) + rad.get(b); let f = 9000 / (d * d) * 6; if (d < want) f += (want - d) * .35; dx /= d; dy /= d; const A = F.get(a), B = F.get(b); A[0] -= dx * f; A[1] -= dy * f; B[0] += dx * f; B[1] += dy * f; }
      for (const [a, b] of ed){ const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, want = (rad.get(a) + rad.get(b)) * .82, f = (d - want) * .09; const A = F.get(a), B = F.get(b); A[0] += dx / d * f; A[1] += dy / d * f; B[0] -= dx / d * f; B[1] -= dy / d * f; }
      for (const n of M){ const f = F.get(n); f[0] -= n.x * .004; f[1] -= n.y * .009; const m = Math.hypot(f[0], f[1]) || 1, c = Math.min(m, 46 * k + 2); n.x += f[0] / m * c; n.y += f[1] / m * c; }
    }
    const xs = M.map(n => n.x), ys = M.map(n => n.y), len = ed.reduce((s, [a, b]) => s + Math.hypot(a.x - b.x, a.y - b.y), 0);
    let thru = 0; for (const [a, b] of ed) for (const n of M) if (n !== a && n !== b && segDist(n.x, n.y, a, b) < 60) thru++;
    const sc = crossings(M, ed) * 900 + thru * 500 + len * .25 + (Math.max(...xs) - Math.min(...xs)) * .3 + (Math.max(...ys) - Math.min(...ys)) * .6;
    if (sc < bs){ bs = sc; best = M.map(n => [n.x, n.y]); }
  }
  M.forEach((n, i) => { n.x = Math.round(best[i][0] / 10) * 10; n.y = Math.round(best[i][1] / 10) * 10; });
  // a relationship between two entities sits between them; two relationships on the same pair move apart
  const pair = {}; for (const r of M) if (r.t === 'rel'){ const L = D.links.filter(l => l.rel === r.id).map(l => E.node(D, l.ent)); if (L.length === 2 && L[0] !== L[1]){ const k = [L[0].id, L[1].id].sort().join(); (pair[k] = pair[k] || []).push([r, L]); } }
  for (const g of Object.values(pair)) if (g.length > 1) g.forEach(([r, [a, b]], i) => { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, o = (i - (g.length - 1) / 2) * 130; r.x = Math.round((a.x + b.x) / 2 - dy / d * o); r.y = Math.round((a.y + b.y) / 2 + dx / d * o); });
  for (let it = 0; it < 60; it++){ let mv = false; for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++){ const a = M[i], b = M[j], A = sizeOf(a), B = sizeOf(b), ox = (A.w + B.w) / 2 + 36 - Math.abs(a.x - b.x), oy = (A.h + B.h) / 2 + 30 - Math.abs(a.y - b.y); if (ox > 0 && oy > 0){ mv = true; if (oy <= ox){ const s = a.y <= b.y ? 1 : -1; a.y -= s * Math.ceil(oy / 2); b.y += s * Math.ceil(oy / 2); } else { const s = a.x <= b.x ? 1 : -1; a.x -= s * Math.ceil(ox / 2); b.x += s * Math.ceil(ox / 2); } } } if (!mv) break; }
  placeAtts(D);
  const x0 = Math.min(...D.nodes.map(n => n.x)), y0 = Math.min(...D.nodes.map(n => n.y)); D.nodes.forEach(n => { n.x = Math.round(n.x - x0 + 90); n.y = Math.round(n.y - y0 + 50); });
  return D;
}
const boxSize = t => { const w = Math.max(150, textW(t.name, 9) + 34, ...t.cols.map(c => textW(c.name, 7.6) + textW(c.type, 6.6) + 62)); return {w: Math.min(340, Math.round(w)), h: 32 + t.cols.length * 22 + 6}; };
/* tables in columns: a table stands to the right of the tables it refers to */
function layoutSchema(S, force){
  if (!force && S.tables.every(t => isFinite(t.x))) return S;
  const dep = {}, {order, late} = topo(S);
  order.forEach(t => { dep[t.name] = Math.max(0, ...t.fks.filter(f => !late.has(f) && !eq(f.ref, t.name) && dep[f.ref] != null).map(f => dep[f.ref] + 1)); });
  const cols = []; order.forEach(t => { (cols[dep[t.name]] = cols[dep[t.name]] || []).push(t); });
  const out = []; cols.filter(Boolean).forEach(c => { let cur = [], h = 0; c.forEach(t => { const z = boxSize(t).h + 40; if (h + z > 760 && cur.length){ out.push(cur); cur = []; h = 0; } cur.push(t); h += z; }); out.push(cur); });
  let x = 30; out.forEach(c => { let y = 30, w = 0; c.forEach(t => { const z = boxSize(t); t.x = x; t.y = y; y += z.h + 40; w = Math.max(w, z.w); }); x += w + 100; });
  return S;
}

/* =====================================================================  sample rows  */
const POOL = {
  first: ['Omar', 'Mona', 'Youssef', 'Salma', 'Karim', 'Nada', 'Hassan', 'Laila', 'Tarek', 'Farah'], last: ['Adel', 'Samir', 'Nour', 'Fathy', 'Kamal', 'Zaki', 'Mansour', 'Ezzat', 'Shawky', 'Hamdy'],
  city: ['Cairo', 'Giza', 'Alexandria', 'Tanta', 'Aswan', 'Luxor', 'Suez', 'Mansoura'], street: ['12 Nile St', '5 Tahrir St', '88 Haram St', '3 Gameat El Dowal', '41 Corniche Rd', '7 Abbas St'],
  word: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Sigma', 'Omega', 'Nova', 'Orion'], status: ['Active', 'Pending', 'Done', 'Cancelled'], method: ['Cash', 'Card', 'Wallet'], desc: ['First note', 'Second note', 'Third note', 'Fourth note'], title: ['Introduction', 'Basics', 'Advanced topics', 'Case studies', 'Workshop', 'Final review']
};
function sampleData(S, n = 6, d = 'mssql'){
  const {order, late} = topo(S), rows = {}, out = [];
  const val = (t, c, i, uq) => {
    const ty = typeInfo(c.type), w = lc(c.name).replace(/[^a-z0-9]/g, ''), pick = a => a[i % a.length] + (uq && i >= a.length ? ' ' + (i + 1) : '');
    for (const ch of t.checks){ const m = new RegExp(`^\\s*[\\["\`]?${c.name.replace(/[^\w]/g, '.')}[\\]"\`]?\\s+IN\\s*\\((.*)\\)\\s*$`, 'i').exec(ch.e); if (m){ const v = splitTop(m[1]); return {raw: v[i % v.length]}; } const g = new RegExp(`${c.name.replace(/[^\w]/g, '.')}[\\]"\`]?\\s*>=?\\s*(\\d+)`, 'i').exec(ch.e); if (g && (ty.k === 'int' || ty.k === 'num')) return +g[1] + 1 + i; }
    const fit = s => { const L = parseInt(ty.a[0]); return ty.k === 'text' && L && s.length > L ? (uq ? s.slice(0, Math.max(0, L - 2)).trim() + (i + 1) : s.slice(0, L)) : s; };
    switch (ty.k){
      case 'int': if (/year/.test(w)) return 2018 + i; if (/age$/.test(w)) return 20 + i * 3; if (/qty|quantity|stock|count|capacity/.test(w)) return uq ? i + 1 : (i + 1) * 5; return uq ? i + 1 : ((i * 7) % 5) + 1;
      case 'num': { const p = ty.a.length ? Math.max(1, (+ty.a[0]) - (+ty.a[1] || 0)) : 6; const b = /salary/.test(w) ? 5000 + i * 1250 : /hours/.test(w) ? 8 + i * 2.5 : /gpa/.test(w) ? 2.4 + (i % 6) * .25 : 100 + i * 75; return Math.min(b, Math.pow(10, p) - 1 - (uq ? i : 0)); }
      case 'date': return `${/birth|bdate|dob/.test(w) ? 1998 + (i % 8) : 2025}-${String((i * 5) % 12 + 1).padStart(2, '0')}-${String((i * 7) % 28 + 1).padStart(2, '0')}`;
      case 'datetime': return `2025-${String(i % 12 + 1).padStart(2, '0')}-10 ${String(9 + i % 9).padStart(2, '0')}:00:00`;
      case 'time': return `${String(9 + i % 10).padStart(2, '0')}:${i % 2 ? '30' : '00'}:00`;
      case 'bool': return i % 2; case 'blob': return null;
      default:
        if (/ssn|nationalid/.test(w)) return fit(String(100200300 + i * 111)); if (/sex|gender/.test(w)) return fit(i % 2 ? 'F' : 'M');
        if (/email|mail/.test(w)) return fit(`${lc(POOL.first[i % 10])}${uq || i > 9 ? i + 1 : ''}@mail.com`); if (/phone|mobile|tel/.test(w)) return fit('010' + String(12345670 + i)); if (/isbn/.test(w)) return fit('978-0-13-' + (100 + i)); if (/plate/.test(w)) return fit(`ABC ${123 + i}`); if (/barcode|licen/.test(w)) return fit(`L${31110 + i}`);
        if (/minit|initial/.test(w)) return 'ABCDEFGHIJ'[i % 10]; if (/^(l|last|sur|family)/.test(w) && /name/.test(w) || /last$/.test(w)) return fit(pick(POOL.last)); if (/(f|first|middle)name|first$/.test(w) || (/name$/.test(w) && /employee|student|customer|patient|doctor|member|trainer|person|librarian|instructor|teacher|professor|staff|author|dependent|supplier|user|guest|client/.test(lc(t.name)))) return fit(/f|first|middle|dependent/.test(w.replace('name', '')) && !/full/.test(w) ? pick(POOL.first) : POOL.first[i % 10] + ' ' + POOL.last[(i * 3) % 10] + (uq && i > 9 ? ' ' + i : ''));
        if (/city|location|branch|country/.test(w)) return fit(pick(POOL.city)); if (/street|address/.test(w)) return fit(pick(POOL.street)); if (/status|state/.test(w)) return fit(pick(POOL.status)); if (/method/.test(w)) return fit(pick(POOL.method)); if (/description|note|comment/.test(w)) return fit(pick(POOL.desc)); if (/title/.test(w)) return fit(pick(POOL.title));
        if (/name$/.test(w)) return fit(`${t.name[0].toUpperCase() + lc(t.name.slice(1)).replace(/_/g, ' ')} ${pick(POOL.word)}`); return fit(uq ? `${c.name.slice(0, 12)} ${i + 1}` : `${pick(POOL.word)}`);
    }
  };
  const isKey = (t, c) => (t.pk.length === 1 && eq(t.pk[0], c.name)) || t.uqs.some(u => u.cols.length === 1 && eq(u.cols[0], c.name));
  const lit = v => v == null ? 'NULL' : typeof v === 'object' ? v.raw : typeof v === 'number' ? String(+v.toFixed(2)) : `'${v.replace(/'/g, "''")}'`;
  for (const t of order){
    const R = rows[lc(t.name)] = [], keys = [t.pk, ...t.uqs.map(u => u.cols)].filter(k => k.length), seen = keys.map(() => new Set());
    for (let tries = 0, i = 0; i < n && tries < n * 40; tries++){
      const r = {}, shift = tries - i;
      let ok = true;
      t.fks.forEach((f, k) => {
        const same1 = eq(f.ref, t.name), P0 = same1 ? R : rows[lc(f.ref)], free = f.cols.filter(c => r[lc(c)] === undefined); if (!free.length) return;
        const nullable = f.cols.every(c => !findC(t, c).nn && !has(t.pk, c));
        if (late.has(f)){ f.cols.forEach((c, j) => { const pt = findT(S, f.ref), pc = findC(pt, f.rcols[j]); r[lc(c)] = val(pt, pc, i % n, true); }); return; } // the other table is filled later with the same values
        if (!P0 || !P0.length){ if (nullable) f.cols.forEach(c => { r[lc(c)] = null; }); else if (same1) f.cols.forEach((c, j) => { r[lc(c)] = {self: lc(f.rcols[j])}; }); else ok = false; return; }
        const uq = keys.some(z => same(z, f.cols)), pr = P0[(uq ? tries : k === 0 ? i : i * (k + 1) + Math.floor(i / 2) + shift) % P0.length]; f.cols.forEach((c, j) => { if (r[lc(c)] === undefined) r[lc(c)] = pr[lc(f.rcols[j])]; });
      });
      if (!ok) break;
      for (const c of t.cols) if (r[lc(c.name)] === undefined) r[lc(c.name)] = val(t, c, i, isKey(t, c) || (has(t.pk, c.name) && !t.fks.some(f => has(f.cols, c.name))));
      for (const k in r) if (r[k] && typeof r[k] === 'object' && r[k].self) r[k] = r[r[k].self];
      const kv = keys.map(k => k.map(c => lit(r[lc(c)])).join('|')); if (kv.some((v, j) => !/^NULL(\|NULL)*$/.test(v) && seen[j].has(v))) { if (tries - i > n * n + 4) break; continue; }
      kv.forEach((v, j) => seen[j].add(v)); R.push(r); i++;
    }
    const cols = t.cols.filter(c => !(c.ai && d === 'mssql')); // IDENTITY fills itself
    R.forEach(r => out.push(`INSERT INTO ${q(t.name, d)}${cols.length < t.cols.length ? ` (${cols.map(c => q(c.name, d)).join(', ')})` : ''} VALUES (${cols.map(c => lit(r[lc(c.name)])).join(', ')});`));
  }
  return out.join('\n');
}
/* the full script: tables, rows, then the keys that close a cycle */
function scriptWith(S, d, data){
  const x = schemaToSQL(S, d); if (d === 'sqlite' && data && topo(S).late.size) data = `PRAGMA foreign_keys = OFF; -- the tables refer to each other\n${data}\nPRAGMA foreign_keys = ON;`;
  return x.create + (data ? '\n\n-- data\n' + data : '') + (x.alter ? '\n\n-- these tables refer to each other, so this key is added after the data\n' + x.alter : '') + '\n'; }

/* =====================================================================  translation to SQLite (to run any dialect)  */
const qq = s => '"' + String(s).replace(/"/g, '""') + '"';
function sqliteDDL(t, as){
  const L = [], ai = t.pk.length === 1 && findC(t, t.pk[0]).ai;
  for (const c of t.cols){
    const y = typeInfo(c.type), pk = has(t.pk, c.name), n = qq(c.name), nm = k => qq(`__${k}:${c.name}:${c.type}`);
    let s = n + ' ' + (ai && pk ? 'INTEGER' : y.k === 'int' || y.k === 'bool' ? 'INT' : y.k === 'num' ? 'NUMERIC' : y.k === 'blob' ? 'BLOB' : 'TEXT');
    if (ai && pk) s += ' PRIMARY KEY AUTOINCREMENT'; else if (c.nn || pk) s += ' NOT NULL';
    if (c.def != null && c.def !== '') s += ` DEFAULT (${toSqlite(c.def, null, true)})`;
    if (y.k === 'int') s += ` CONSTRAINT ${nm('int')} CHECK (typeof(${n}) IN ('integer','null'))`; else if (y.k === 'num') s += ` CONSTRAINT ${nm('num')} CHECK (typeof(${n}) IN ('integer','real','null'))`;
    else if (y.k === 'date') s += ` CONSTRAINT ${nm('date')} CHECK (${n} IS NULL OR date(${n}) IS NOT NULL)`;
    else if (y.k === 'text' && parseInt(y.a[0])) s += ` CONSTRAINT ${nm('len')} CHECK (length(${n}) <= ${parseInt(y.a[0])})`;
    L.push(s);
  }
  if (t.pk.length && !ai) L.push(`PRIMARY KEY (${t.pk.map(qq).join(', ')})`);
  for (const u of t.uqs) L.push(`UNIQUE (${u.cols.map(qq).join(', ')})`);
  for (const c of t.checks) L.push(`CONSTRAINT ${qq(c.name || 'CHECK ' + c.e)} CHECK (${toSqlite(c.e, null, true)})`);
  for (const f of t.fks) L.push(`FOREIGN KEY (${f.cols.map(qq).join(', ')}) REFERENCES ${qq(f.ref)}${f.rcols.length ? `(${f.rcols.map(qq).join(', ')})` : ''}${f.del ? ' ON DELETE ' + f.del : ''}${f.upd ? ' ON UPDATE ' + f.upd : ''}`);
  return `CREATE TABLE ${qq(as || t.name)} (${L.join(', ')})`;
}
/* rewrites one query / DML statement: TOP, MINUS, FROM DUAL, ALL / ANY, text + text, DELETE t, ISNULL … */
function toSqlite(src, S, expr){
  let T = tokens(src).filter(t => !isO(t, ';')).map(t => Object.assign({}, t));
  const id = (v, o) => Object.assign({t: 'id', v}, o), op = v => ({t: 'op', v}), up = t => t && t.t === 'id' ? t.v.toUpperCase() : '';
  const close = i => { let d = 0; for (let j = i; j < T.length; j++){ if (isO(T[j], '(')) d++; if (isO(T[j], ')') && --d === 0) return j; } throw new DbError('A ")" is missing', T[i].line); };
  if (!expr){
    if (up(T[0]) === 'DELETE' && T[1] && up(T[1]) !== 'FROM') T.splice(1, 0, id('FROM'));
    if (up(T[0]) === 'INSERT' && T[1] && !['INTO', 'OR'].includes(up(T[1]))) T.splice(1, 0, id('INTO'));
    if (up(T[0]) === 'TRUNCATE'){ T.splice(0, up(T[1]) === 'TABLE' ? 2 : 1, id('DELETE'), id('FROM')); }
  }
  for (let i = 0; i < T.length; i++){ // schema prefixes dbo.X
    if (up(T[i]) === 'DBO' && isO(T[i + 1], '.')) T.splice(i, 2);
  }
  for (let i = 0; i < T.length; i++){
    const u = up(T[i]);
    if (u === 'MINUS') T[i] = id('EXCEPT');
    else if (u === 'FROM' && up(T[i + 1]) === 'DUAL') T.splice(i--, 2);
    else if ((u === 'EXCEPT' || u === 'INTERSECT') && up(T[i + 1]) === 'ALL') throw new DbError(`${u} ALL is not supported here: use ${u}`, T[i].line);
    else if (u === 'ISNULL' && isO(T[i + 1], '(')) T[i] = id('IFNULL');
    else if ((u === 'SYSDATE' || u === 'CURDATE' || u === 'NOW') ){ if (isO(T[i + 1], '(') && isO(T[i + 2], ')')) T.splice(i + 1, 2); T[i] = id(u === 'NOW' ? 'CURRENT_TIMESTAMP' : 'CURRENT_DATE'); }
    else if (u === 'CROSS' && up(T[i + 1]) === 'JOIN') ;
    else if (u === 'CAST' || u === 'N' && T[i + 1] && T[i + 1].t === 'str' && T[i + 1].s === T[i].e){ if (u === 'N') T.splice(i, 1); }
    else if (T[i].t === 'str' && /^\s*[{]/.test(T[i].v)) ;
  }
  // SELECT TOP n … → … LIMIT n     and   OFFSET a ROWS FETCH NEXT b ROWS ONLY
  for (let i = 0; i < T.length; i++){
    if (up(T[i]) === 'TOP' && (up(T[i - 1]) === 'SELECT' || up(T[i - 1]) === 'DISTINCT')){
      let n, k = 2; if (isO(T[i + 1], '(')){ n = T[i + 2]; k = 4; } else n = T[i + 1];
      if (!n || n.t !== 'num') continue; if (up(T[i + k]) === 'PERCENT') throw new DbError('TOP … PERCENT is not supported here', T[i].line);
      T.splice(i, k); let d = 0, j = i; for (; j < T.length; j++){ if (isO(T[j], '(')) d++; if (isO(T[j], ')') && d-- === 0) break; }
      T.splice(j, 0, id('LIMIT'), n);
    }
    if (up(T[i]) === 'FETCH' && ['FIRST', 'NEXT'].includes(up(T[i + 1]))){
      const n = T[i + 2] && T[i + 2].t === 'num' ? T[i + 2] : null; let e = i + (n ? 3 : 2); while (['ROW', 'ROWS', 'ONLY'].includes(up(T[e]))) e++;
      let s = i, off = null; for (let j = i - 1; j >= 0 && j > i - 4; j--) if (up(T[j]) === 'OFFSET'){ off = T[j + 1]; s = j; }
      T.splice(s, e - s, id('LIMIT'), n || {t: 'num', v: '1'}, ...(off ? [id('OFFSET'), off] : [])); i = s;
    }
  }
  // a θ ALL (query) / ANY / SOME
  for (let i = 0; i < T.length; i++){
    const u = up(T[i]); if (!['ALL', 'ANY', 'SOME'].includes(u) || !isO(T[i + 1], '(') || !T[i - 1] || T[i - 1].t !== 'op' || !['=', '<', '>', '<=', '>=', '<>', '!='].includes(T[i - 1].v)) continue;
    const e = close(i + 1), sub = T.slice(i + 2, e), o = T[i - 1]; let a = i - 2;
    if (isO(T[a], ')')){ let d = 0; for (; a >= 0; a--){ if (isO(T[a], ')')) d++; if (isO(T[a], '(') && --d === 0) break; } if (isName(T[a - 1]) && !['AND', 'OR', 'NOT', 'WHERE', 'HAVING', 'ON', 'WHEN'].includes(up(T[a - 1]))) a--; }
    while (isO(T[a - 1], '.')) a -= 2;
    const left = T.slice(a, i - 1), cond = [op('('), ...left, o, id('_v'), op(')')];
    const body = [...(u === 'ALL' ? [id('NOT')] : []), id('EXISTS'), op('('), id('WITH'), id('_q'), op('('), id('_v'), op(')'), id('AS'), op('('), ...sub, op(')'), id('SELECT'), {t: 'num', v: '1'}, id('FROM'), id('_q'), id('WHERE'), ...cond, ...(u === 'ALL' ? [id('IS'), id('NOT'), id('TRUE')] : []), op(')')];
    T.splice(a, e - a + 1, ...body); i = a + 6;
  }
  // (SELECT …) UNION (SELECT …): SQLite wants the two sides without brackets
  const SETOP = ['UNION', 'EXCEPT', 'INTERSECT'];
  for (let i = 0; i < T.length; i++) if (isO(T[i], '(') && up(T[i + 1]) === 'SELECT'){ const e = close(i); if (SETOP.includes(up(T[e + 1])) || SETOP.includes(up(T[i - 1])) || (up(T[i - 1]) === 'ALL' && up(T[i - 2]) === 'UNION') || (i === 0 && !expr)) T.splice(i, 0, id('SELECT'), op('*'), id('FROM')); if (T[i] && up(T[i]) === 'SELECT') i += 3; }
  // text + text
  if (S || expr){
    const isTxt = i => { const t = T[i]; if (!t) return false; if (t.t === 'str') return !/^\s*-?\d+(\.\d+)?\s*$/.test(t.v); if (!isName(t) || !S) return false; const f = S.tables.map(x => findC(x, t.v)).filter(Boolean); return f.length > 0 && f.every(c => ['text', 'long'].includes(typeInfo(c.type).k)); };
    for (let i = 1; i < T.length - 1; i++) if (isO(T[i], '+') && (isTxt(i - 1) || isTxt(isO(T[i + 2], '.') ? i + 3 : i + 1) )) T[i] = op('||');
  }
  let s = ''; T.forEach((t, i) => {
    const p = T[i - 1]; const v = t.t === 'str' ? `'${t.v.replace(/'/g, "''")}'` : t.t === 'qid' ? qq(t.v) : t.t === 'dq' ? qq(t.v) : t.v;
    s += (i && !isO(t, '.') && !isO(p, '.') && !isO(t, ',') && !isO(t, ')') && !isO(p, '(') && !(isO(t, '(') && p.t === 'id' && !/^(IN|AND|OR|NOT|AS|ON|WHERE|FROM|SELECT|VALUES|EXISTS|UNION|EXCEPT|INTERSECT|BY|HAVING|JOIN|THEN|WHEN|ELSE|CASE|LIKE|BETWEEN|IS|ALL|INTO)$/i.test(p.v)) ? ' ' : '') + v;
  });
  return s;
}

/* =====================================================================  normalization  */
const N = {};
const sorted = (R, X) => R.filter(a => X.has(a));
/* "R(A,B,C)" or "A, B, C"  and  "A,B -> C; C -> D" or "AB->C" when every attribute is one letter */
N.parse = (attText, fdText) => {
  const m = /^\s*([\p{L}\p{N}_ ]*?)\s*\(([\s\S]*)\)\s*;?\s*$/u.exec(attText), name = m && m[1].trim() ? clean(m[1]) : 'R';
  const strip = s => s.trim().replace(/[*_]+$|^_+/g, '').trim();
  const R = [...new Set((m ? m[2] : attText).split(/[,;\n\t]+/).map(strip).filter(Boolean))];
  if (R.length === 1 && /^[A-Z]{2,}$/.test(R[0]) && !/->|→/.test(R[0])) R.splice(0, 1, ...R[0]);
  const find = (s, line) => { const x = R.find(a => a === s) || R.find(a => eq(a, s)); if (x) return [x]; if (/^[\p{L}\p{N}]+$/u.test(s) && s.length > 1){ const L = [...s].map(c => R.find(a => a === c) || R.find(a => eq(a, c))); if (L.every(Boolean)) return L; } throw new DbError(`"${s}" is not one of the attributes`, line); };
  const F = [];
  fdText.split('\n').forEach((ln, i) => ln.replace(/(\/\/|--).*$/, '').split(';').forEach(one => {
    if (!one.trim()) return; const p = one.split(/->|→|=>/); if (p.length !== 2) throw new DbError(`Write a dependency as A, B -> C (line "${one.trim()}")`, i + 1);
    const side = s => [...new Set(s.replace(/[{}]/g, '').split(/[,\s]+/).filter(Boolean).reduce((o, w) => o.concat(w), []))]; let l, r;
    const multi = s => { const whole = s.replace(/[{}]/g, '').split(',').map(x => x.trim()).filter(Boolean); try { return whole.flatMap(x => find(x, i + 1)); } catch (e) { return side(s).flatMap(x => find(x, i + 1)); } };
    l = [...new Set(multi(p[0]))]; r = [...new Set(multi(p[1]))]; if (!l.length || !r.length) throw new DbError(`A side is empty in "${one.trim()}"`, i + 1);
    F.push({l, r});
  }));
  return {name, R, F};
};
N.closure = (X, F, trace) => { const C = new Set(X); let go = true; while (go){ go = false; for (const f of F) if (f.l.every(a => C.has(a)) && f.r.some(a => !C.has(a))){ const nw = f.r.filter(a => !C.has(a)); nw.forEach(a => C.add(a)); if (trace) trace.push({f, add: nw}); go = true; } } return C; };
N.keys = (R, F) => {
  const inR = new Set(F.flatMap(f => f.r.filter(a => !f.l.includes(a)))), must = R.filter(a => !inR.has(a)), mid = R.filter(a => inR.has(a) && F.some(f => f.l.includes(a)));
  const all = X => { const C = N.closure(X, F); return R.every(a => C.has(a)); };
  if (all(must)) return [must]; if (mid.length > 18) throw new DbError('Too many attributes to search for every key (18 is the most that can appear on both sides)');
  const out = [], comb = (k, s, cur) => { if (cur.length === k){ const X = must.concat(cur); if (!out.some(o => o.every(a => X.includes(a))) && all(X)) out.push(R.filter(a => X.includes(a))); return; } for (let i = s; i < mid.length; i++){ cur.push(mid[i]); comb(k, i + 1, cur); cur.pop(); } };
  for (let k = 1; k <= mid.length; k++) comb(k, 0, []); return out.length ? out : [R.slice()];
};
N.cover = F => {
  let G = F.flatMap(f => f.r.filter(a => !f.l.includes(a)).map(a => ({l: f.l.slice(), r: [a]})));
  for (const g of G) for (const a of g.l.slice()) if (g.l.length > 1 && N.closure(g.l.filter(x => x !== a), G).has(g.r[0])) g.l = g.l.filter(x => x !== a);
  const k = g => [...g.l].sort().join() + '>' + g.r[0]; const seen = new Set(); G = G.filter(g => !seen.has(k(g)) && seen.add(k(g)));
  for (let i = G.length - 1; i >= 0; i--){ const H = G.filter((_, j) => j !== i); if (N.closure(G[i].l, H).has(G[i].r[0])) G = H; }
  return G;
};
N.group = G => { const o = []; for (const g of G){ const h = o.find(x => x.l.length === g.l.length && x.l.every(a => g.l.includes(a))); if (h) h.r.push(...g.r.filter(a => !h.r.includes(a))); else o.push({l: g.l.slice(), r: g.r.slice()}); } return o; };
/* dependencies that hold inside a smaller relation */
N.project = (Ri, F) => {
  if (Ri.length <= 1) return []; const L = Ri.filter(a => F.some(f => f.l.includes(a))), out = []; if (L.length > 14) throw new DbError('Too many attributes to project the dependencies');
  for (let m = 1; m < 1 << L.length; m++){ const X = L.filter((_, i) => m >> i & 1), C = N.closure(X, F), r = Ri.filter(a => C.has(a) && !X.includes(a)); if (r.length) out.push({l: X, r}); }
  return N.group(N.cover(out));
};
N.analyse = (R, F) => {
  const keys = N.keys(R, F), prime = new Set(keys.flat()), non = R.filter(a => !prime.has(a)), sup = X => { const C = N.closure(X, F); return R.every(a => C.has(a)); };
  const v2 = [], v3 = [], vb = [];
  for (const K of keys) for (let m = 1; m < (1 << K.length) - 1; m++){ const X = K.filter((_, i) => m >> i & 1), C = N.closure(X, F); for (const a of non) if (C.has(a) && !X.some(z => N.closure(X.filter(y => y !== z), F).has(a)) && !v2.some(v => v.a === a && v.x.join() === X.join())) v2.push({x: X, a, k: K}); }
  for (const g of N.cover(F)) if (!sup(g.l)){ const a = g.r[0]; vb.push({x: g.l, a}); if (!prime.has(a)) v3.push({x: g.l, a, partial: keys.some(K => g.l.every(y => K.includes(y)))}); }
  return {keys, prime: R.filter(a => prime.has(a)), non, v2, v3, vb, nf: v2.length ? '1NF' : v3.length ? '2NF' : vb.length ? '3NF' : 'BCNF'};
};
const cap = s => s[0].toUpperCase() + s.slice(1);
N.nameFor = (key, used, base) => { let n = key.length > 1 ? base : cap(key[0].replace(/[_ ]?(id|no|num|number|code|cd|#)$/i, '') || key[0]); n = clean(n); let s = n, i = 2; while (used.has(lc(s))) s = n + '_' + i++; used.add(lc(s)); return s; };
N.normalize = (name, R, F) => {
  const G = N.cover(F), A = N.analyse(R, F), pk = A.keys[0], used = new Set(), mk = (attrs, key, nm) => ({name: nm, attrs: R.filter(a => attrs.includes(a)), key, fds: N.project(attrs, F)});
  const out = {pk, A, stages: []}; const main = {name, attrs: R.slice(), key: pk, fds: N.group(G)}; out.stages.push({nf: '1NF', rels: [main], why: []});
  /* 2NF: move every non-prime attribute that depends on part of a key */
  let r2 = [main]; const why2 = [];
  if (A.v2.length){
    const byX = []; for (const v of A.v2){ if (byX.some(b => b.as.includes(v.a))) { const b = byX.find(z => z.as.includes(v.a)); if (b.x.length <= v.x.length) continue; b.as = b.as.filter(a => a !== v.a); } const b = byX.find(z => z.x.join() === v.x.join()); if (b) b.as.push(v.a); else byX.push({x: v.x, as: [v.a]}); }
    const gone = new Set(); r2 = []; for (const b of byX.filter(z => z.as.length)){ b.as.forEach(a => gone.add(a)); }
    used.add(lc(name)); r2.push(mk(R.filter(a => !gone.has(a)), pk, name));
    for (const b of byX.filter(z => z.as.length)){ r2.push(mk(b.x.concat(b.as), b.x, N.nameFor(b.x, used, b.x.map(cap).join('_')))); why2.push(`{${b.x.join(', ')}} is only part of the key {${A.v2.find(v => v.x.join() === b.x.join()).k.join(', ')}} but it already gives ${b.as.join(', ')} (partial dependency) → own table.`); }
  }
  out.stages.push({nf: '2NF', rels: r2, why: why2});
  /* 3NF: one table per left side of the minimal cover (synthesis), so no dependency is lost */
  const why3 = []; let r3 = r2;
  for (const r of r2){ const seen = {}; N.analyse(r.attrs, r.fds).v3.forEach(v => { (seen[v.x.join(', ')] = seen[v.x.join(', ')] || []).push(v.a); }); for (const x in seen) why3.push(`In ${r.name}, ${x} is not a key but it gives ${seen[x].join(', ')} (transitive dependency) → own table.`); }
  const lost2 = N.group(G.filter(g => !N.closure(g.l, r2.flatMap(r => r.fds)).has(g.r[0])));
  if (lost2.length) why3.push(`${lost2.map(f => f.l.join(', ') + ' → ' + f.r.join(', ')).join('; ')} has no table of its own after 2NF, so it gets one.`);
  if (why3.length){
    let parts = N.group(G).map(g => ({key: g.l, attrs: [...new Set(g.l.concat(g.r))]})); const is3 = at => !N.analyse(at, N.project(at, F)).v3.length;
    for (let i = 0; i < parts.length; i++) for (let j = parts.length - 1; j > i; j--) if (parts[j].key.every(x => N.closure(parts[i].key, F).has(x)) && parts[i].key.every(x => N.closure(parts[j].key, F).has(x))){ const u = [...new Set(parts[i].attrs.concat(parts[j].attrs))]; if (is3(u)){ parts[i] = {key: parts[i].key, attrs: u}; parts.splice(j, 1); } }
    if (!parts.some(p => { const C = N.closure(p.attrs, F); return R.every(x => C.has(x)); })) parts.unshift({key: pk, attrs: pk.slice()});
    parts = parts.filter((p, i) => !parts.some((z, j) => j !== i && p.attrs.every(x => z.attrs.includes(x)) && (z.attrs.length > p.attrs.length || j < i)));
    const top = parts.find(p => pk.every(x => p.attrs.includes(x))) || parts.find(p => { const C = N.closure(p.attrs, F); return R.every(x => C.has(x)); }), used3 = new Set([lc(name)]);
    r3 = [top, ...parts.filter(p => p !== top)].map(p => { if (p === top) return mk(p.attrs, pk.every(x => p.attrs.includes(x)) ? pk : p.key, name); const was = r2.find(r => r.name !== name && r.key.join() === p.key.join() && !used3.has(lc(r.name))); if (was) used3.add(lc(was.name)); return mk(p.attrs, p.key, was ? was.name : N.nameFor(p.key, used3, p.key.map(cap).join('_'))); });
  }
  out.stages.push({nf: '3NF', rels: r3, why: why3});
  /* BCNF */
  const whyB = [], usedB = new Set(r3.map(r => lc(r.name))), rb = [];
  const split = r => { const v = N.analyse(r.attrs, r.fds).vb[0]; if (!v){ rb.push(r); return; } const C = N.closure(v.x, r.fds), gv = r.attrs.filter(a => C.has(a) && !v.x.includes(a)); whyB.push(`In ${r.name}, ${v.x.join(', ')} → ${gv.join(', ')} but ${v.x.join(', ')} is not a superkey → split.`); const one = mk(v.x.concat(gv), v.x, N.nameFor(v.x, usedB, v.x.map(cap).join('_'))), rest = r.attrs.filter(a => !gv.includes(a)), two = mk(rest, null, r.name); two.key = N.keys(two.attrs, two.fds)[0]; split(two); split(one); };
  r3.forEach(split); out.stages.push({nf: 'BCNF', rels: rb, why: whyB});
  for (const s of out.stages){ const U = s.rels.flatMap(r => r.fds); s.lost = N.group(G.filter(g => !N.closure(g.l, U).has(g.r[0]))); s.lossless = N.lossless(R, F, s.rels.map(r => r.attrs)); }
  return out;
};
/* the chase (matrix) test */
N.lossless = (R, F, parts) => {
  const M = parts.map((p, i) => R.map(a => p.includes(a) ? 'a' : 'b' + i)); let go = true;
  while (go){ go = false; for (const f of F){ const L = f.l.map(a => R.indexOf(a)), G = {}; M.forEach((r, i) => { const k = L.map(j => r[j] + ':' + j).join(); (G[k] = G[k] || []).push(i); }); for (const g of Object.values(G)) if (g.length > 1) for (const a of f.r){ const j = R.indexOf(a), v = g.map(i => M[i][j]), t = v.includes('a') ? 'a' : v.slice().sort()[0]; g.forEach(i => { if (M[i][j] !== t){ M[i][j] = t; go = true; } }); } } }
  return M.some(r => r.every(x => x === 'a'));
};
/* relations → schema with foreign keys */
N.toSchema = (rels, types = {}) => {
  const S = {tables: rels.map(r => { const t = newTable(clean(r.name)); t.cols = r.attrs.map(a => ({name: clean(a), type: types[a] || guessType(a)})); t.pk = r.key.map(clean); return t; })};
  for (const t of S.tables) for (const p of S.tables) if (p !== t && p.pk.every(c => findC(t, c)) && !(same(p.pk, t.pk) && S.tables.indexOf(p) > S.tables.indexOf(t))) if (!(p.pk.length === t.cols.length)) t.fks.push({cols: p.pk.slice(), ref: p.name, rcols: p.pk.slice()});
  return S;
};
/* a pasted table: first line = column names; tabs, | , or several spaces between cells (or commas when there are no tabs) */
N.readTable = src => {
  const L = src.replace(/\r/g, '').split('\n').filter(l => l.trim() && !/^[\s|:+-]+$/.test(l)); if (L.length < 2) throw new DbError('Paste a table: the first line has the column names, then one line per row');
  const sep = L[0].includes('\t') ? /\t/ : L[0].includes('|') ? /\|/ : L[0].includes(';') ? /;/ : / {2,}/.test(L[0].trim()) ? / {2,}/ : /,/;
  const cut = l => { l = sep.source === '\\|' ? l.trim().replace(/^\||\|$/g, '') : l; return l.split(sep).map(s => s.trim()); };
  const head = cut(L[0]).map(h => h.replace(/[*]/g, '').trim()), rows = L.slice(1).map(cut);
  rows.forEach((r, i) => { if (r.length > head.length) throw new DbError(`Row ${i + 1} has ${r.length} cells but there are ${head.length} columns. Put a tab or | between the cells.`, i + 2); while (r.length < head.length) r.push(''); });
  return {head, rows, listSep: sep.source === ',' ? /\s*\/\s*/ : /\s*,\s*/};
};
/* one value per cell: lists of the same length go together, others are combined */
N.toAtomic = T => {
  const multi = new Set(), rows = [];
  for (const r of T.rows){
    const c = r.map(v => { const p = v.split(T.listSep).filter(Boolean); return p.length > 1 && !/^\d{1,3}(,\d{3})+$/.test(v) ? p : [v]; }); c.forEach((p, i) => { if (p.length > 1) multi.add(i); });
    const lens = [...new Set(c.map(p => p.length).filter(n => n > 1))]; let out = [c.map(p => p.length > 1 ? null : p[0])];
    for (const n of lens) out = out.flatMap(o => Array.from({length: n}, (_, k) => o.map((v, i) => c[i].length === n ? c[i][k] : v)));
    rows.push(...out);
  }
  return {head: T.head, rows, multi: [...multi].map(i => T.head[i])};
};
/* minimal dependencies that no row contradicts (left side up to 2 attributes) */
N.mine = T => {
  const n = T.head.length, F = [], holds = (X, a) => { const m = new Map(); for (const r of T.rows){ const k = X.map(i => r[i]).join('\u0001'); if (m.has(k)){ if (m.get(k) !== r[a]) return false; } else m.set(k, r[a]); } return true; };
  const uniq = X => new Set(T.rows.map(r => X.map(i => r[i]).join('\u0001'))).size;
  for (let a = 0; a < n; a++){ const single = []; for (let i = 0; i < n; i++) if (i !== a && holds([i], a)){ single.push(i); F.push({l: [i], r: [a], u: uniq([i])}); } for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (i !== a && j !== a && !single.includes(i) && !single.includes(j) && holds([i, j], a)) F.push({l: [i, j], r: [a], u: uniq([i, j])}); }
  return F.map(f => ({l: f.l.map(i => T.head[i]), r: f.r.map(i => T.head[i]), rep: f.u < T.rows.length}));
};

root.dbcore = {DbError, tokens, statements, typeInfo, guessType, sqlToSchema, applyDDL, schemaToSQL, mergeScript, scriptWith, tableSQL, DIALECTS, q, qq, dialectType, topo, textToSchema, schemaToText, newErd, E, addAtts, attText, textToErd, erdToText, checkErd, erdToSchema, schemaToErd, layoutErd, placeAtts, layoutSchema, boxSize, sizeOf, sampleData, sqliteDDL, toSqlite, N, findT, findC, newTable, clean, uid, eq, has, isW, isO, isName, splitTop, P, RESERVED, resolveFk};
if (typeof module !== 'undefined') module.exports = root.dbcore;
})(typeof window !== 'undefined' ? (window.EC = window.EC || {}) : this);
