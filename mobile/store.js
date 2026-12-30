/* Keeps all data on this phone and answers the same "API" calls as app.py.
   In the APK it uses SQLite in the app's private storage and also writes a backup file to Documents.
   In a browser it uses IndexedDB. */
'use strict';
const Store = (() => {
  const native = !!globalThis.Capacitor?.isNativePlatform?.();

  /* A backend runs change({data, previous}) atomically. change returns the keys to save (null deletes). */
  function browserBackend() {
    let opened;
    const open = () => opened ||= new Promise((ok, no) => {
      const r = indexedDB.open('inventory-tracker', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
    return async change => {
      const db = await open();
      return new Promise((ok, no) => {
        const tx = db.transaction('kv', 'readwrite'), kv = tx.objectStore('kv');
        const data = kv.get('data'), previous = kv.get('previous');
        let failure;
        previous.onsuccess = () => {
          try {
            for (const [k, v] of Object.entries(change({ data:data.result, previous:previous.result }) || {}))
              v === null ? kv.delete(k) : kv.put(v, k);
          } catch (e) { failure = e; tx.abort(); }
        };
        tx.oncomplete = () => ok(); tx.onabort = () => no(failure || tx.error);
      });
    };
  }

  function sqliteBackend() {
    const sql = Capacitor.Plugins.CapacitorSQLite, database = 'inventory';
    let opened, queue = Promise.resolve();
    const open = () => opened ||= (async () => {
      // after a page reload the native side may still hold the connection
      await sql.createConnection({ database, version:1, encrypted:false, mode:'no-encryption', readonly:false })
        .catch(e => { if (!/already exists/i.test(e.message)) throw e; });
      await sql.open({ database, readonly:false });
      await sql.execute({ database, statements:'CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);' });
    })();
    return change => {
      const run = queue.then(async () => {  // one change at a time
        await open();
        const { values = [] } = await sql.query({ database, statement:'SELECT key, value FROM kv', values:[] });
        const old = Object.fromEntries(values.filter(r => r.key).map(r => [r.key, JSON.parse(r.value)]));
        const set = Object.entries(change(old) || {}).map(([k, v]) => v === null
          ? { statement:'DELETE FROM kv WHERE key=?', values:[k] }
          : { statement:'INSERT OR REPLACE INTO kv (key, value) VALUES (?,?)', values:[k, JSON.stringify(v)] });
        if (set.length) await sql.executeSet({ database, set, transaction:true });
      });
      queue = run.catch(() => {});
      return run;
    };
  }

  const transact = native ? sqliteBackend() : browserBackend();

  async function read() {
    let data;
    await transact(s => { data = s.data; });
    return data || Core.empty();
  }

  /* APK only. One file per day for this install, in Documents, so it survives uninstalling. */
  let installId;
  async function saveFile() {
    if (!installId) {
      // a new install must not reuse the old install's file names: Android would refuse to overwrite them
      const id = localStorage.getItem('installId') || Math.random().toString(36).slice(2, 8);
      localStorage.setItem('installId', id); installId = id;
    }
    const path = `InventoryTracker/inventory-${Core.today()}-${installId}.json`;
    await Capacitor.Plugins.Filesystem.writeFile({ path, data:JSON.stringify(await read()), directory:'DOCUMENTS', encoding:'utf8', recursive:true });
    return 'Documents/' + path;
  }

  /* A failed backup must not look like a failed save, or the entry gets typed twice. */
  async function autoBackup() {
    if (!native) return;
    try { await saveFile(); }
    catch (e) { alert('Saved on the phone, but the backup file could not be written: ' + e.message); }
  }

  /* One transaction per change, so a rejected or interrupted change saves nothing. */
  async function write(change, keepUndo) {
    await transact(s => {
      const old = s.data || Core.empty(), next = change(structuredClone(old)) || old;
      return keepUndo ? { data:next, previous:old } : { data:next };
    });
    await autoBackup();
  }

  async function undo() {
    let found = false;
    await transact(s => { if (!s.previous) return; found = true; return { data:s.previous, previous:null }; });
    if (found) await autoBackup();
    return found;
  }

  async function api(url, opt = {}) {
    const u = new URL(url, 'http://app'), path = u.pathname.replace('/api/', ''), method = opt.method || 'GET';
    try {
      if (method === 'GET') {
        const views = { items:Core.items, summary:Core.summary, timeseries:Core.timeseries, 'item-stats':Core.itemStats, transactions:Core.transactions, forecast:Core.forecast };
        // Narrow the data to the ticked items first. Costs are worked out per item, so figures stay correct.
        const only = new Set(u.searchParams.getAll('item').filter(Boolean));
        u.searchParams.delete('item');
        let data = await read();
        if (only.size) data = { ...data, ...Object.fromEntries(['items', 'purchases', 'sales'].map(k => [k, data[k].filter(r => only.has(r.item_code))])) };
        return views[path](data, u.searchParams);
      }
      if (method === 'DELETE') {
        const [kind, id] = path.split('/');
        await write(d => { Core.remove(d, kind, Number(id)); return d; }, true);
      } else {
        const add = { items:Core.addItem, purchases:Core.addPurchase, sales:Core.addSale }[path];
        await write(d => { add(d, JSON.parse(opt.body)); return d; });
      }
      return { ok:true };
    } catch (e) { return { error:e.message }; }
  }

  const restore = backup => write(() => backup, true);
  return { native, api, read, restore, undo, saveFile };
})();
