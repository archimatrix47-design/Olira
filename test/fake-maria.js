// A stand-in for the MariaDB server: rows in a Map, and exactly the statements lib/lead-store.js
// sends. Used by test/lead-store.test.js and test/enquiry-emails.test.js; holds no test itself.
import assert from 'node:assert/strict';

/** A stand-in MariaDB: rows in a Map, the store's statements only. */
export function fakeMaria() {
  const rows = new Map();
  const db = { rows, down: false, tables: new Set(), dropped: [], queries: [], locks: 0 };
  const fail = () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3306'), { code: 'ECONNREFUSED' });
  async function query(sql, params = []) {
    if (db.down) throw fail();
    db.queries.push(sql);
    const s = sql.replace(/\s+/g, ' ').trim();
    let m;
    if (/^CREATE TABLE IF NOT EXISTS (\w+)/.test(s)) { db.tables.add(RegExp.$1); return [{}]; }
    if (s === 'SELECT 1') return [[{ 1: 1 }]];
    if (/^DROP TABLE IF EXISTS (\w+)$/.test(s)) { db.dropped.push(RegExp.$1); db.tables.delete(RegExp.$1); return [{}]; }
    if (/^SELECT GET_LOCK/.test(s)) { db.locks++; return [[{ got: 1 }]]; }
    if (/^SELECT RELEASE_LOCK/.test(s)) return [[{ released: 1 }]];
    if (/^SELECT COUNT\(\*\) AS n FROM \w+$/.test(s)) return [[{ n: rows.size }]];
    if (/^INSERT IGNORE INTO \w+ \(id, created_at, updated_at, line, status, name, email, company, product, assignee, doc\) VALUES/.test(s)) {
      const [id, created, updated, line, status, name, email, company, product, assignee, doc] = params;
      assert.ok(created instanceof Date && updated instanceof Date, 'times go in as dates');
      if (!rows.has(id)) rows.set(id, { id, created, version: 1, line, status, name, email, company, product, assignee, doc });
      return [{ affectedRows: rows.has(id) ? 1 : 0 }];
    }
    if (/^SELECT doc FROM \w+ ORDER BY created_at DESC, id DESC$/.test(s)) {
      return [[...rows.values()].sort((a, b) => b.created - a.created || (b.id > a.id ? 1 : -1)).map((r) => ({ doc: r.doc }))];
    }
    if (/^SELECT doc, version FROM \w+ WHERE id = \?$/.test(s)) return [rows.has(params[0]) ? [{ doc: rows.get(params[0]).doc, version: rows.get(params[0]).version }] : []];
    if (/^SELECT version FROM \w+ WHERE id = \?$/.test(s)) return [rows.has(params[0]) ? [{ version: rows.get(params[0]).version }] : []];
    if ((m = s.match(/^UPDATE \w+ SET updated_at = \?, version = version \+ 1, line = \?, status = \?, name = \?, email = \?, company = \?, product = \?, assignee = \?, doc = \? WHERE id = \? AND version = \?$/))) {
      const [, line, status, name, email, company, product, assignee, doc, id, version] = params;
      const r = rows.get(id);
      if (!r || r.version !== version) return [{ affectedRows: 0 }];
      Object.assign(r, { line, status, name, email, company, product, assignee, doc, version: r.version + 1 });
      return [{ affectedRows: 1 }];
    }
    if (/^DELETE FROM \w+ WHERE id = \?$/.test(s)) { const had = rows.delete(params[0]); return [{ affectedRows: had ? 1 : 0 }]; }
    throw new Error(`the stand-in does not know: ${s}`);
  }
  const conn = { query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
  db.pool = { query, getConnection: async () => { if (db.down) throw fail(); return conn; }, end: async () => {} };
  return db;
}
