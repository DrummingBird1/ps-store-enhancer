/**
 * A small in-memory stand-in for the parts of IndexedDB that extension/data/db.js uses, so unit tests need no extra
 * package. It copies values in and out, undoes an aborted transaction, and finishes a transaction that has no request
 * left, like the real one. It is NOT a full implementation: the real database is exercised in the browser tests.
 */
const keyText = (k) => JSON.stringify(k);
const pathValue = (v, p) => (Array.isArray(p) ? p.map((x) => v[x]) : v[p]);

function createIndexedDB() {
  const databases = new Map();
  const control = { failOpen: false, failPutAfter: Infinity };

  function makeTransaction(data, names) {
    const tx = { error: null, oncomplete: null, onabort: null, onerror: null };
    const before = new Map(names.map((n) => [n, new Map(data.get(n).rows)]));
    let pending = 0;
    let finished = false;
    const settle = () =>
      setImmediate(() => {
        if (finished || pending) return;
        finished = true;
        tx.oncomplete && tx.oncomplete();
      });
    tx.abort = () => {
      if (finished) throw new Error("InvalidStateError");
      finished = true;
      for (const [n, rows] of before) data.get(n).rows = rows;
      setImmediate(() => tx.onabort && tx.onabort());
    };
    const request = (work) => {
      if (finished) throw new Error("TransactionInactiveError");
      const r = { result: undefined, error: null, onsuccess: null, onerror: null };
      pending++;
      queueMicrotask(() => {
        if (finished) {
          r.error = new Error("AbortError"); // a request still waiting when its transaction is undone
          r.onerror && r.onerror();
          return;
        }
        try {
          r.result = work();
          r.onsuccess && r.onsuccess();
        } catch (e) {
          r.error = tx.error = e;
          r.onerror && r.onerror();
          if (!finished) tx.abort();
        }
        pending--;
        settle();
      });
      return r;
    };
    const out = (v) => (v === undefined ? undefined : structuredClone(v));
    tx.objectStore = (name) => {
      const store = data.get(name);
      const put = (value) => {
        const v = structuredClone(value);
        return request(() => {
          if (control.failPutAfter-- <= 0) throw new Error("QuotaExceededError");
          if (store.auto && v[store.keyPath] === undefined) v[store.keyPath] = ++store.seq;
          const key = pathValue(v, store.keyPath);
          if ([].concat(key).some((k) => k === undefined || k === null || Number.isNaN(k))) throw new Error("DataError");
          store.rows.set(keyText(key), v);
          return key;
        });
      };
      return {
        put,
        add: put,
        get: (key) => request(() => out(store.rows.get(keyText(key)))),
        getAll: () => request(() => [...store.rows.values()].map(out)),
        getAllKeys: () => request(() => [...store.rows.values()].map((v) => pathValue(v, store.keyPath))),
        count: () => request(() => store.rows.size),
        delete: (key) => request(() => void store.rows.delete(keyText(key))),
        clear: () => request(() => void store.rows.clear()),
        index: (i) => {
          if (!store.indexes.has(i)) throw new Error("NotFoundError");
          const hits = (value) => [...store.rows.values()].filter((v) => v[store.indexes.get(i)] === value);
          return {
            getAll: (value) => request(() => hits(value).map(out)),
            getAllKeys: (value) => request(() => hits(value).map((v) => pathValue(v, store.keyPath)))
          };
        }
      };
    };
    settle();
    return tx;
  }

  return {
    control,
    open(name) {
      const r = { result: undefined, error: null };
      setImmediate(() => {
        if (control.failOpen) {
          r.error = new Error("UnknownError");
          r.onerror && r.onerror();
          return;
        }
        const isNew = !databases.has(name);
        if (isNew) databases.set(name, new Map());
        const data = databases.get(name);
        r.result = {
          objectStoreNames: { contains: (n) => data.has(n) },
          createObjectStore(n, { keyPath, autoIncrement }) {
            const store = { keyPath, auto: !!autoIncrement, seq: 0, rows: new Map(), indexes: new Map() };
            data.set(n, store);
            return { createIndex: (i, p) => void store.indexes.set(i, p) };
          },
          transaction: (names) => makeTransaction(data, names),
          close() {}
        };
        if (isNew) r.onupgradeneeded && r.onupgradeneeded();
        r.onsuccess && r.onsuccess();
      });
      return r;
    }
  };
}

module.exports = { createIndexedDB };
