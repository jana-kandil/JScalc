/* What the SQL editor knows (no DOM): suggestions from the tables of the database, hover text, function help, formatting.
   complete(text, pos, env) → {from, options:[{label, type, detail, info, apply, snippet, boost}], exact} | null
   env = {S: schema, views: [names], values(table, column) → values in the data, d: dialect} */
(function(root){
'use strict';
const C = root.dbcore || (typeof require !== 'undefined' ? require('./dbcore.js') : null), {eq, findT, findC, has} = C;
const FN = {
 COUNT: ['COUNT(expression)', 'Number of rows. COUNT(*) counts every row, COUNT(column) skips NULL.'], SUM: ['SUM(number)', 'Total of a column.'], AVG: ['AVG(number)', 'Average of a column. NULL is skipped.'], MIN: ['MIN(expression)', 'Smallest value.'], MAX: ['MAX(expression)', 'Largest value.'],
 ROUND: ['ROUND(number, decimals)', 'Rounds to a number of decimals.'], ABS: ['ABS(number)', 'Value without its sign.'], UPPER: ['UPPER(text)', 'Text in capital letters.'], LOWER: ['LOWER(text)', 'Text in small letters.'], LEN: ['LEN(text)', 'Number of characters (SQL Server).'], LENGTH: ['LENGTH(text)', 'Number of characters (MySQL, Oracle).'],
 SUBSTRING: ['SUBSTRING(text, start, length)', 'Part of a text. The first character is 1.'], SUBSTR: ['SUBSTR(text, start, length)', 'Part of a text (Oracle).'], LEFT: ['LEFT(text, count)', 'First characters.'], RIGHT: ['RIGHT(text, count)', 'Last characters.'], REPLACE: ['REPLACE(text, old, new)', 'Changes every old part to the new one.'], TRIM: ['TRIM(text)', 'Removes spaces at both ends.'], CONCAT: ['CONCAT(text1, text2)', 'Joins texts.'],
 COALESCE: ['COALESCE(value1, value2)', 'The first value that is not NULL.'], ISNULL: ['ISNULL(value, replacement)', 'Replaces NULL (SQL Server).'], IFNULL: ['IFNULL(value, replacement)', 'Replaces NULL (MySQL).'], NVL: ['NVL(value, replacement)', 'Replaces NULL (Oracle).'], NULLIF: ['NULLIF(value1, value2)', 'NULL when the two are equal.'], CAST: ['CAST(value AS type)', 'Changes the type.'],
 YEAR: ['YEAR(date)', 'Year of a date.'], MONTH: ['MONTH(date)', 'Month of a date, 1 to 12.'], DAY: ['DAY(date)', 'Day of the month.'], GETDATE: ['GETDATE()', 'Date and time now (SQL Server).'], DATEDIFF: ['DATEDIFF(unit, start, end)', 'Difference between two dates in YEAR, MONTH or DAY.']
};
const TYPES = {mssql: 'INT BIGINT DECIMAL(10,2) FLOAT VARCHAR(50) NVARCHAR(50) CHAR(1) DATE TIME DATETIME BIT', mysql: 'INT BIGINT DECIMAL(10,2) DOUBLE VARCHAR(50) TEXT CHAR(1) DATE TIME DATETIME BOOLEAN', oracle: 'NUMBER NUMBER(10,2) VARCHAR2(50) CHAR(1) CLOB DATE TIMESTAMP', sqlite: 'INTEGER REAL TEXT NUMERIC DATE'};
const KW = new Set(`SELECT DISTINCT TOP FROM WHERE AND OR NOT IN IS NULL LIKE BETWEEN EXISTS ALL ANY SOME AS ON USING JOIN INNER LEFT RIGHT FULL OUTER CROSS NATURAL GROUP BY HAVING ORDER ASC DESC UNION INTERSECT EXCEPT MINUS LIMIT OFFSET FETCH NEXT ROWS ONLY CASE WHEN THEN ELSE END INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW INDEX ALTER ADD COLUMN DROP CONSTRAINT PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CASCADE BEGIN COMMIT ROLLBACK TRANSACTION WITH IDENTITY AUTO_INCREMENT TRUNCATE RENAME TO GO`.split(' '));
const CLAUSE = new Set(['SELECT', 'FROM', 'JOIN', 'ON', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'SET', 'INTO', 'VALUES', 'UPDATE', 'TABLE', 'REFERENCES', 'UNION', 'INTERSECT', 'EXCEPT', 'MINUS', 'DESCRIBE', 'LIMIT', 'KEY', 'VIEW']);
const bare = s => /^["\[`]/.test(s) ? s.slice(1, -1) : s;
/* tolerant reader for half-written SQL: strings and comments keep their place */
function lex(src){
  const out = [], re = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|N?'(?:[^']|'')*(?:'|$)|"[^"\n]*(?:"|(?=\n)|$)|\[[^\]\n]*(?:\]|(?=\n)|$)|`[^`\n]*(?:`|(?=\n)|$)|[\p{L}_#@$][\p{L}\p{N}_#@$]*|\d+(?:\.\d+)?|<>|<=|>=|!=|\|\||\S/gu; let m;
  while ((m = re.exec(src))){ const v = m[0], c = v[0]; out.push({v, s: m.index, e: m.index + v.length, t: v.startsWith('--') || v.startsWith('/*') ? 'com' : c === "'" || /^N'/.test(v) ? 'str' : c === '"' || c === '[' || c === '`' ? 'qid' : /[\p{L}_#@$]/u.test(c) ? 'w' : /\d/.test(c) ? 'num' : 'op'}); }
  return out;
}
const U = t => t && t.t === 'w' ? t.v.toUpperCase() : '';
const nameTok = t => t && (t.t === 'qid' || (t.t === 'w' && !KW.has(U(t))));
/* the statement round the cursor: tables in scope, clause, tokens before the cursor */
function scope(text, pos){
  const all = lex(text), at = all.find(t => t.s < pos && pos < t.e || (t.e === pos && t.t === 'com' && t.v.startsWith('--')) || (t.e === pos && (t.t === 'str' && (t.v.length === 1 || !t.v.endsWith("'")))));
  if (at && (at.t === 'com' || at.t === 'str')) return {inside: at.t, tok: at};
  const L = all.filter(t => t.t !== 'com'); let a = 0, b = L.length;
  L.forEach((t, i) => { if (t.v === ';' || (U(t) === 'GO' && !/\S/.test(text.slice(text.lastIndexOf('\n', t.s - 1) + 1, t.s)))){ if (t.e <= pos) a = i + 1; else if (b === L.length && t.s >= pos) b = i; } });
  const T = L.slice(a, b); let group = [0], id = 0; const G = T.map(t => { if (t.v === ')' && group.length > 1) group.pop(); const g = group.slice(); if (t.v === '(') group.push(++id); return g; });
  let n = 0; while (n < T.length && T[n].e <= pos) n++;
  // a word that touches the cursor is being typed
  let word = null, k = n; if (k && T[k - 1].e === pos && (T[k - 1].t === 'w' || T[k - 1].t === 'num')){ word = T[k - 1]; k--; } else if (T[k] && T[k].s < pos){ word = T[k]; }
  const last = T[k - 1], chain = k ? (last.v === '(' ? (G[k] && G[k].length > G[k - 1].length ? G[k] : G[k - 1].concat(-1)) : last.v === ')' ? G[k - 1] : G[k - 1]) : [0];
  const inG = g => chain.includes(g[g.length - 1]);
  const src = [];
  for (let i = 0; i < T.length; i++){ const w = U(T[i]); if (!['FROM', 'JOIN', 'UPDATE', 'INTO', 'TABLE', 'REFERENCES'].includes(w)) continue; let j = i + 1;
    for (;;){ if (!nameTok(T[j]) || T[j] === word && w !== 'UPDATE' && w !== 'INTO') break; let nm = T[j]; if (T[j + 1] && T[j + 1].v === '.' && nameTok(T[j + 2])){ nm = T[j + 2]; j += 2; } j++; if (U(T[j]) === 'AS') j++; let al = null; if (nameTok(T[j]) && T[j] !== word && w !== 'INTO' && w !== 'TABLE' && w !== 'REFERENCES'){ al = bare(T[j].v); j++; } src.push({name: bare(nm.v), alias: al, g: G[i], i, kw: w}); if (w === 'FROM' && T[j] && T[j].v === ','){ j++; continue; } break; } }
  const mine = chain[chain.length - 1]; let clause = '', ci = -1; for (let i = k - 1; i >= 0; i--) if (G[i][G[i].length - 1] === mine && CLAUSE.has(U(T[i]))){ clause = U(T[i]); ci = i; break; }
  return {T, G, k, word, prev: last, prev2: T[k - 2], chain, clause, ci, tables: src.filter(s => inG(s.g)), start: T.length ? T[0] : null};
}
function complete(text, pos, env, explicit){
  const c = scope(text, pos), S = env.S || {tables: []}, d = env.d || 'mssql', q = n => C.q(n, d), views = env.views || [], dead = {from: pos, options: [], exact: false}; if (c.inside) return null;
  const word = c.word ? text.slice(c.word.s, pos) : '', from = c.word ? c.word.s : pos, P = c.prev, pw = U(P), O = []; if (/^\d/.test(word)) return null;
  const add = (label, type, detail, o) => O.push(Object.assign({label, type, detail}, o));
  const real = t => findT(S, t.name), scoped = c.tables.map(t => ({t: real(t), as: t.alias || t.name, src: t})).filter(x => x.t);
  const colInfo = (t, k) => { const pk = has(t.pk, k.name), f = t.fks.find(z => has(z.cols, k.name)); return `${t.name}.${k.name}  ${k.type}${pk ? '  primary key' : ''}${f ? `  → ${f.ref}` : ''}${k.nn && !pk ? '  NOT NULL' : ''}`; };
  const cols = (L, boost = 3) => { const cnt = {}; L.forEach(x => x.t.cols.forEach(k => { const n = k.name.toLowerCase(); cnt[n] = (cnt[n] || 0) + 1; })); const seen = new Set(); L.forEach(x => x.t.cols.forEach(k => { const near = x.src && x.src.g[x.src.g.length - 1] === c.chain[c.chain.length - 1] ? 1 : 0, dup = cnt[k.name.toLowerCase()] > 1, lb = dup ? `${x.as}.${k.name}` : k.name; if (seen.has(lb.toLowerCase())) return; seen.add(lb.toLowerCase()); add(lb, 'property', `${k.type.toLowerCase()}${dup ? '' : ' · ' + x.as}`, {info: colInfo(x.t, k), apply: dup ? `${q(x.as)}.${q(k.name)}` : q(k.name), boost: boost + near + (has(x.t.pk, k.name) ? .5 : 0)}); })); };
  const tabs = boost => { S.tables.forEach(t => add(t.name, 'class', `${t.cols.length} columns`, {info: t.cols.map(k => k.name).join(', '), apply: q(t.name), boost})); views.forEach(v => add(v, 'interface', 'view', {apply: q(v), boost})); };
  const kws = (s, boost = 0) => s.split('|').forEach(w => add(w, 'keyword', '', {boost}));
  const fns = boost => Object.entries(FN).forEach(([n, f]) => add(n, 'function', f[0], {info: f[1], snippet: /\(\)$/.test(f[0]) ? `${n}()` : `${n}(\${})`, boost}));
  const joins = () => { const L = []; scoped.forEach((x, i) => { const other = scoped.filter((_, j) => j !== i); x.t.fks.forEach(f => { const r = other.find(o => eq(o.t.name, f.ref) && (o.src !== x.src)); if (r) L.push(f.cols.map((k, n) => `${q(x.as)}.${q(k)} = ${q(r.as)}.${q(f.rcols[n])}`).join(' AND ')); }); }); return [...new Set(L)]; };
  const done = () => { if (!O.length) return null; const lw = word.toLowerCase(); return {from, options: O, exact: !!word && O.some(o => o.label.toLowerCase() === lw)}; };
  // table.column
  if (P && P.v === '.'){ const n = bare((c.prev2 || {v: ''}).v), x = scoped.find(z => eq(z.as, n)) || scoped.find(z => eq(z.t.name, n)) || (findT(S, n) && {t: findT(S, n), as: n}); if (!x) return null; x.t.cols.forEach(k => add(k.name, 'property', k.type.toLowerCase(), {info: colInfo(x.t, k), apply: q(k.name), boost: 1})); add('*', 'keyword', 'every column'); return done(); }
  // a new statement
  if (!P){
    if (!word && !explicit) return null;
    kws('SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE|ALTER TABLE|DROP TABLE|CREATE VIEW|WITH|DESCRIBE|BEGIN TRANSACTION|COMMIT|ROLLBACK', 2);
    const T0 = S.tables[0] ? q(S.tables[0].name) : 'table'; [['sel', 'SELECT … FROM … WHERE', `SELECT \${*}\nFROM \${${T0}}\nWHERE \${condition};`], ['selg', 'SELECT … GROUP BY', `SELECT \${column}, COUNT(*)\nFROM \${${T0}}\nGROUP BY \${column};`], ['selj', 'SELECT … JOIN', `SELECT \${*}\nFROM \${${T0}} AS A\n  JOIN \${table} AS B ON \${A.id = B.id};`], ['ins', 'INSERT INTO … VALUES', `INSERT INTO \${${T0}} (\${columns})\nVALUES (\${values});`], ['upd', 'UPDATE … SET … WHERE', `UPDATE \${${T0}}\nSET \${column = value}\nWHERE \${condition};`], ['del', 'DELETE FROM … WHERE', `DELETE FROM \${${T0}}\nWHERE \${condition};`], ['ct', 'CREATE TABLE', `CREATE TABLE \${NAME} (\n  \${ID} INT PRIMARY KEY,\n  \${Name} ${d === 'oracle' ? 'VARCHAR2' : 'VARCHAR'}(50) NOT NULL\n);`], ['fk', 'ALTER TABLE … ADD FOREIGN KEY', `ALTER TABLE \${table}\n  ADD CONSTRAINT \${fk_name} FOREIGN KEY (\${column}) REFERENCES \${parent}(\${key});`]].forEach(s => add(s[0], 'text', s[1], {snippet: s[2], boost: 1})); return done();
  }
  const first = U(c.start), after = nameTok(P) || P.t === 'str' || P.t === 'num' || P.v === ')' || P.v === '*' || ['NULL', 'END', 'ASC', 'DESC'].includes(pw);
  // CREATE TABLE ( … ) and ALTER TABLE
  if (first === 'CREATE' && U(c.T[1]) === 'TABLE' && c.chain.length > 1 && c.clause !== 'REFERENCES'){
    if (P.v === '(' || P.v === ','){ if (c.chain.length > 2) return null; if (!word && !explicit) return null; kws('CONSTRAINT|PRIMARY KEY|FOREIGN KEY|UNIQUE|CHECK'); return done(); }
    if (nameTok(P) && c.prev2 && (c.prev2.v === '(' || c.prev2.v === ',')) { TYPES[d].split(' ').forEach((t, i) => add(t, 'type', '', {boost: -i / 10})); return done(); }
    if (!word && !explicit) return null; if (pw === 'KEY' || pw === 'CHECK') return null; kws('NOT NULL|NULL|PRIMARY KEY|FOREIGN KEY|UNIQUE|DEFAULT|CHECK|REFERENCES|ON DELETE CASCADE|ON UPDATE CASCADE' + (d === 'mssql' ? '|IDENTITY(1,1)' : d === 'mysql' ? '|AUTO_INCREMENT' : '')); return done();
  }
  if (['FROM', 'UPDATE', 'INTO', 'TABLE', 'REFERENCES', 'DESCRIBE', 'VIEW'].includes(pw) || pw === 'JOIN' || (P.v === ',' && c.clause === 'FROM')){
    if (pw === 'TABLE' && first === 'CREATE' || pw === 'VIEW' && first === 'CREATE') return null;
    if (pw === 'JOIN') scoped.forEach(x => { const go = (o, on, b) => add(`${o.name} ON ${on}`, 'class', 'by foreign key', {apply: `${q(o.name)} ON ${on}`, boost: b}); x.t.fks.forEach(f => { const o = findT(S, f.ref); if (o && o !== x.t) go(o, f.cols.map((k, i) => `${q(x.as)}.${q(k)} = ${q(o.name)}.${q(f.rcols[i])}`).join(' AND '), 6); }); S.tables.forEach(o => { if (o !== x.t) o.fks.filter(f => eq(f.ref, x.t.name)).forEach(f => go(o, f.cols.map((k, i) => `${q(o.name)}.${q(k)} = ${q(x.as)}.${q(f.rcols[i])}`).join(' AND '), 5)); }); });
    if (pw === 'REFERENCES') S.tables.forEach(t => t.pk.length && add(`${t.name}(${t.pk.join(', ')})`, 'class', 'primary key', {apply: `${q(t.name)}(${t.pk.map(q).join(', ')})`, boost: 5}));
    if (pw === 'INTO') S.tables.forEach(t => add(`${t.name} (…) VALUES (…)`, 'text', 'all columns', {snippet: `${q(t.name)} (${t.cols.filter(k => !k.ai).map(k => q(k.name)).join(', ')})\nVALUES (${t.cols.filter(k => !k.ai).map(k => '${' + (C.typeInfo(k.type).num || /INT|DEC|NUM|FLOAT|REAL|DOUBLE|BIT/i.test(k.type) ? k.name : `'${k.name}'`) + '}').join(', ')});`, boost: 0}));
    tabs(3); return done();
  }
  if (P.v === '(' && ['IN', 'EXISTS', 'ALL', 'ANY', 'SOME'].includes(U(c.prev2))) kws('SELECT', 7);
  // a value of a column: the ones in the data
  const opv = /^(=|<>|!=)$/.test(P.v) || pw === 'LIKE' || (P.v === '(' && U(c.prev2) === 'IN') || (P.v === ',' && c.chain.length > 1 && (() => { let i = c.k - 1; while (i >= 0 && c.T[i].v !== '(') i--; return U(c.T[i - 1]) === 'IN'; })());
  if (opv && env.values){ let i = c.k - 1; while (i >= 0 && !(nameTok(c.T[i]) && c.G[i].length <= c.chain.length)) i--; const n = c.T[i], x = n && scoped.find(z => findC(z.t, bare(n.v)) && (!(c.T[i - 1] && c.T[i - 1].v === '.') || eq(z.as, bare(c.T[i - 2].v)))); if (x){ const k = findC(x.t, bare(n.v)); env.values(x.t.name, k.name).slice(0, 12).forEach((v, j) => add(typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`, 'constant', 'in ' + k.name, {boost: 6 - j / 20})); } }
  if (after && !(P.v === '*' && c.prev2 && (c.prev2.t === 'num' || nameTok(c.prev2)))){
    if (!word && !explicit) return null;
    if (c.clause === 'SELECT') kws('FROM|AS|DISTINCT', 4); if (['FROM', 'JOIN'].includes(c.clause)) kws('JOIN|LEFT JOIN|RIGHT JOIN|FULL OUTER JOIN|INNER JOIN|CROSS JOIN|NATURAL JOIN|ON|WHERE|AS|GROUP BY|ORDER BY', 4);
    if (c.clause === 'UPDATE') kws('SET', 5); if (c.clause === 'INTO') kws('VALUES|SELECT', 5); if (['WHERE', 'ON', 'HAVING'].includes(c.clause)) kws('AND|OR|IN|NOT IN|LIKE|BETWEEN|IS NULL|IS NOT NULL|GROUP BY|ORDER BY|HAVING|JOIN|LEFT JOIN|WHERE', 4); if (c.clause === 'SET') kws('WHERE', 5);
    if (c.clause === 'GROUP') kws('HAVING|ORDER BY', 4); if (c.clause === 'ORDER') kws('ASC|DESC' + (d === 'mssql' || d === 'oracle' ? '|OFFSET' : '|LIMIT'), 4); if (first === 'ALTER') kws('ADD|ADD CONSTRAINT|DROP COLUMN|DROP CONSTRAINT|RENAME COLUMN|ALTER COLUMN|FOREIGN KEY|PRIMARY KEY|REFERENCES', 4);
    kws('UNION|INTERSECT|EXCEPT|THEN|ELSE|END|WHEN'); return done();
  }
  if (c.clause === 'ON' || pw === 'ON') joins().forEach(j => add(j, 'property', 'by foreign key', {apply: j, boost: 8}));
  if (pw === 'ORDER' || pw === 'GROUP'){ kws('BY', 5); return done(); } if (pw === 'IS'){ kws('NULL|NOT NULL', 5); return done(); } if (pw === 'INSERT'){ kws('INTO', 5); return done(); } if (pw === 'DELETE'){ kws('FROM', 5); return done(); } if (['CREATE', 'DROP', 'ALTER'].includes(pw)){ kws('TABLE|VIEW|INDEX', 5); return done(); } if (['LEFT', 'RIGHT', 'FULL', 'OUTER', 'INNER', 'CROSS', 'NATURAL'].includes(pw)){ kws('JOIN|OUTER JOIN', 5); return done(); } if (pw === 'AS') return null;
  // columns wanted here
  if (c.clause === 'INTO' && c.chain.length > 1 || first === 'ALTER'){ if (scoped.length) cols(scoped.slice(0, 1)); return done(); }
  if (c.clause === 'VALUES') return word ? (kws('NULL|DEFAULT'), done()) : null;
  const quiet = P.t === 'op' && !['(', ',', '=', '<', '>', '<=', '>=', '<>', '!='].includes(P.v); if (!word && !explicit && (quiet || P.v === '(' && !['IN', 'EXISTS', 'ALL', 'ANY'].includes(U(c.prev2)) && !FN[U(c.prev2)] && c.clause === 'FROM')) return null;
  if (c.clause === 'GROUP'){ const i = c.T.findIndex((t, n) => U(t) === 'SELECT' && c.G[n][c.G[n].length - 1] === c.chain[c.chain.length - 1]); let dep = 0, item = [], items = []; for (let n = i + 1; i >= 0 && n < c.T.length && U(c.T[n]) !== 'FROM'; n++){ const t = c.T[n]; if (t.v === '(') dep++; if (t.v === ')') dep--; if (t.v === ',' && !dep){ items.push(item); item = []; } else item.push(t); } items.push(item); const plain = items.filter(x => x.length && !x.some(t => t.v === '(' || t.v === '*')).map(x => { const as = x.findIndex(t => U(t) === 'AS'); return text.slice(x[0].s, x[(as < 0 ? x.length : as) - 1].e); }); if (plain.length > 1) add(plain.join(', '), 'property', 'every plain column of SELECT', {boost: 7}); }
  if (scoped.length) cols(scoped); else if (word || explicit) S.tables.forEach(t => t.cols.forEach(k => { if (!O.some(o => eq(o.label, k.name))) add(k.name, 'property', `${k.type.toLowerCase()} · ${t.name}`, {info: colInfo(t, k), apply: q(k.name), boost: 1}); }));
  if (c.clause === 'SELECT' && (pw === 'SELECT' || pw === 'DISTINCT')){ add('*', 'keyword', 'every column', {boost: 4}); if (scoped.length) add('All columns by name', 'text', scoped.map(x => x.as).join(', '), {apply: scoped.flatMap(x => x.t.cols.map(k => (scoped.length > 1 ? q(x.as) + '.' : '') + q(k.name))).join(', '), boost: 2}); kws('DISTINCT' + (d === 'mssql' ? '|TOP' : ''), 1); }
  c.tables.forEach(t => { const n = t.alias || t.name; if (scoped.some(x => eq(x.as, n))) add(n, 'class', t.alias ? t.name : 'table', {apply: q(n), boost: .5}); });
  if (c.clause !== 'SET' || P.v !== ',') fns(0); if (word || explicit) kws('CASE|NOT|NULL|EXISTS|SELECT|ALL|ANY'); return done();
}
/* the function call round the cursor and which of its arguments the cursor is in */
function signature(text, pos){
  const T = lex(text.slice(Math.max(0, pos - 3000), pos)).filter(t => t.t !== 'com'); let d = 0, n = 0;
  const lt = T[T.length - 1]; if (lt && lt.t === 'str' && !(lt.v.length > 1 && lt.v.endsWith("'"))) T.pop();
  for (let i = T.length - 1; i >= 0; i--){ const v = T[i].v; if (v === ';') return null; if (v === ')') d++; else if (v === '('){ if (d){ d--; continue; } const f = T[i - 1] && FN[U(T[i - 1])]; if (!f) return null; const args = f[0].slice(f[0].indexOf('(') + 1, -1).split(', ').filter(Boolean); return args.length ? {name: U(T[i - 1]), args, active: Math.min(n, args.length - 1), doc: f[1]} : null; } else if (v === ',' && !d) n++; }
  return null;
}
/* what is under the mouse */
function hover(text, pos, S){
  const t = lex(text).find(z => z.s <= pos && pos < z.e); if (!t || (t.t !== 'w' && t.t !== 'qid')) return null; const n = bare(t.v), c = scope(text, t.e), out = h => Object.assign({from: t.s, to: t.e}, h);
  const L = (c.tables || []).map(x => ({t: findT(S, x.name), as: x.alias || x.name})).filter(x => x.t), al = L.find(x => eq(x.as, n)), before = lex(text.slice(0, t.s)).filter(z => z.t !== 'com').slice(-2), dot = before[1] && before[1].v === '.' && before[1].e === t.s, own = dot && L.find(x => eq(x.as, bare(before[0].v))), nx = lex(text.slice(t.e))[0];
  if (nx && nx.v === '(' && FN[n.toUpperCase()] && t.t === 'w') return out({title: FN[n.toUpperCase()][0], lines: [FN[n.toUpperCase()][1]]});
  const tb = !dot && (al ? al.t : findT(S, n)); if (tb) return out({title: (al && !eq(al.as, tb.name) ? `${al.as} = ` : '') + tb.name, lines: tb.cols.map(k => { const f = tb.fks.find(z => has(z.cols, k.name)); return `${k.name}  ${k.type}${has(tb.pk, k.name) ? '  PK' : ''}${f ? `  → ${f.ref}` : ''}`; })});
  const W = own ? [own] : L.length ? L : S.tables.map(x => ({t: x})), f = W.filter(x => findC(x.t, n)); if (!f.length || KW.has(n.toUpperCase())) return null;
  return out({title: n, lines: f.slice(0, 5).map(x => { const k = findC(x.t, n), r = x.t.fks.find(z => has(z.cols, n)); return `${x.t.name}  ${k.type}${has(x.t.pk, n) ? '  PK' : ''}${k.nn ? '  NOT NULL' : ''}${r ? `  → ${r.ref}` : ''}`; })});
}
/* one clause per line, keywords in capitals. The words themselves never change. */
function format(src){
  const T = lex(src), up = t => t.t === 'w' && KW.has(U(t)) && !(FN[U(t)] && false), out = []; let line = '', ind = 0, st = [{sel: false, base: 0, list: false}], cl = '', btw = 0, first = '', head = [];
  const pad = n => '  '.repeat(Math.max(0, n)), nl = n => { if (line.trim()) out.push(line.trimEnd()); line = pad(n); }, top = () => st[st.length - 1];
  const START = new Set(['SELECT', 'FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'UNION', 'INTERSECT', 'EXCEPT', 'MINUS', 'VALUES', 'SET', 'LIMIT', 'OFFSET']), JN = new Set(['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'NATURAL']);
  T.forEach((t, i) => {
    const p = T[i - 1], x = T[i + 1], w = U(t), pw = U(p), gap = p ? src.slice(p.e, t.s) : '', K = top();
    if (t.t === 'com'){ if (!p || gap.includes('\n')){ nl(first ? K.base + 1 : 0); line += t.v; } else line = line.trimEnd() + ' ' + t.v; if (t.v.startsWith('--') || (x && src.slice(t.e, x.s).includes('\n'))) nl(first ? K.base + 1 : 0); return; }
    if (t.v === ';'){ line = (line.trim() ? line.trimEnd() : (line = out.pop() || '', /--/.test(line) ? (out.push(line), '') : line)) + ';'; if (!(x && x.t === 'com' && !src.slice(t.e, x.s).includes('\n'))) nl(0); if (x && /\n\s*\n/.test(src.slice(t.e, x.s))) out.push(''); st = [{base: 0}]; first = ''; head = []; btw = 0; return; }
    if (w === 'GO' && gap.includes('\n')){ nl(0); line += 'GO'; nl(0); st = [{base: 0}]; first = ''; head = []; return; }
    if (!first) first = w || '('; if (head.length < 3) head.push(w);
    const call = x && x.v === '(' && FN[w], isIn = pw === 'INSERT' || pw === 'DELETE';
    if (!call && START.has(w) && i && first !== 'CREATE' && first !== 'ALTER' && !(isIn && w === 'FROM') && !(w === 'SET' && pw === 'ON') && p.v !== '(' && !['UNION'].includes(w === 'ALL' ? '' : '')) nl(K.base);
    else if (!call && START.has(w) && first === 'CREATE' && head[1] === 'VIEW' && i && p.v !== '(') nl(K.base);
    else if (!call && ((JN.has(w) && !JN.has(pw)) || (w === 'JOIN' && !JN.has(pw) && pw !== 'OUTER')) && p) nl(K.base + 1);
    else if ((w === 'AND' && !btw || w === 'OR') && !K.flat && !K.cas) nl(K.base + 1);
    if (w === 'BETWEEN') btw++; else if (w === 'AND' && btw) btw--; if (w === 'CASE') K.cas = (K.cas || 0) + 1; if (w === 'END' && K.cas) K.cas--;
    if (t.v === ')'){ const z = st.length > 1 ? st.pop() : K; if (z.sel || z.list) nl(z.out); line = z.sel || z.list ? line : line.trimEnd(); line += ')'; return; }
    const noGap = !p || /^\s*$/.test(line) || p.v === '(' || p.v === '.' || t.v === '.' || t.v === ',' || (t.v === '(' && p && (FN[pw] || (p.t !== 'op' && !KW.has(pw) && !gap) || (p.t === 'w' && !gap && !['IN', 'AND', 'OR', 'NOT', 'EXISTS', 'ALL', 'ANY', 'SOME', 'VALUES', 'ON', 'WHERE', 'AS', 'KEY', 'CHECK', 'UNIQUE', 'BY', 'SELECT', 'FROM', 'JOIN', 'THEN', 'WHEN', 'ELSE', 'SET', 'UNION', 'EXCEPT', 'INTERSECT', 'MINUS'].includes(pw)))) || (p.t === 'op' && /^[-+@:]$/.test(p.v) && !gap && T[i - 2] && T[i - 2].t === 'op');
    if (!noGap) line = line.replace(/ *$/, ' '); line += up(t) && !(p && p.v === '.') ? t.v.toUpperCase() : t.v;
    if (t.v === '('){ const sel = x && ['SELECT', 'WITH'].includes(U(x)), list = !sel && first === 'CREATE' && head[1] === 'TABLE' && st.length === 1, cur = Math.floor(/^ */.exec(line)[0].length / 2); st.push({sel, list, base: sel || list ? cur + 1 : K.base, out: cur, flat: !sel}); if (sel || list) nl(cur + 1); }
    if (t.v === ',' && (K.list || (first === 'INSERT' && st.length === 1 && T.slice(0, i).some(z => U(z) === 'VALUES')))) nl(K.list ? K.base : 1);
  });
  nl(0); const res = out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + (src.endsWith('\n') ? '\n' : ''); const same = s => lex(s).map(t => t.t === 'w' ? t.v.toUpperCase() : t.v).join('\u0001'); return same(res) === same(src) ? res : src;
}
root.sqlsense = {complete, signature, hover, format, lex, scope, FN, KW};
if (typeof module !== 'undefined') module.exports = root.sqlsense;
})(typeof window !== 'undefined' ? (window.EC = window.EC || {}) : this);
