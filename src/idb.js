// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Acceso a una base IndexedDB que se recupera sola si el sistema corta la conexión.
// Safari en iPhone pierde a veces la conexión ("Connection to Indexed Database server lost") cuando
// la app pasó rato en segundo plano. Los datos siguen ahí: basta con reabrir la conexión y reintentar.

/**
 * Devuelve run(mode, fn): abre la base (una vez), ejecuta fn(store) en una transacción y
 * resuelve con el .result de lo que fn devuelva. Si falla, reabre la conexión y reintenta (3 veces).
 */
export function idbRunner(name, storeName, upgrade, { version = 1, tries = 3 } = {}) {
  let dbp = null;
  const db = () => (dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = () => upgrade(req.result);
    req.onsuccess = () => {
      const d = req.result;
      d.onclose = () => { dbp = null; }; // el sistema cerró la base: la próxima vez se reabre
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  }).catch((err) => { dbp = null; throw err; }));

  const once = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(storeName, mode);
      const out = fn(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(out?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  return async function run(mode, fn) {
    let last;
    for (let i = 0; i < tries; i += 1) {
      try {
        return await once(mode, fn);
      } catch (err) {
        last = err;
        try { (await dbp)?.close(); } catch { /* ya cerrada */ }
        dbp = null;
        await new Promise((res) => setTimeout(res, 150 * (i + 1)));
      }
    }
    throw last;
  };
}
