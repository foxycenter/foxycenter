// Limpieza de datos viejos de WalletConnect (emparejamientos y sesiones
// guardadas) sin pasar por el relay. Las funciones internas de WalletConnect
// que borran sesiones/emparejamientos esperan respuesta del relay y pueden
// quedarse colgadas si el websocket no conecta.

export const WC_RETRY_KEY = 'foxyswap.wc.uriRetry'
export const WC_DB = 'WALLET_CONNECT_V2_INDEXED_DB'
// Almacén que usa @walletconnect/keyvaluestorage (idb-keyval) dentro de WC_DB.
export const WC_STORE = 'keyvaluestorage'

// IMPORTANTE (causa de «Generando enlace seguro…» sin fin, 6-dic-2026):
// NUNCA se borra la base WC_DB con indexedDB.deleteDatabase. idb-keyval deja su
// conexión abierta y no atiende `versionchange`, así que cualquier pestaña de
// FoxySwap abierta (incluida la propia) BLOQUEA el borrado; la petición queda
// pendiente para siempre y TODA apertura posterior de la base (pestaña nueva,
// pestaña recargada, la pestaña que abre Trust al volver) queda en cola detrás:
// WalletConnect no arranca y nunca hay enlace. Comprobado en Chrome headless:
// al cerrar las demás pestañas el enlace aparece al instante.
// En su lugar se VACÍA el almacén con una transacción normal (no cambia la
// versión, no espera a nadie, no bloquea a nadie).

export function clearLocalStorageKeys(storage) {
  try {
    const keys = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && (key.startsWith('wc@2:') || key.startsWith('wc_'))) keys.push(key)
    }
    keys.forEach((key) => storage.removeItem(key))
  } catch {
    // almacenamiento no disponible
  }
}

async function withTimeout(promise, ms) {
  let timer
  try {
    await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Vacía el almacén de WalletConnect sin borrar la base (ver nota arriba).
// Resultado: 'cleared' | 'timeout' (la apertura quedó en cola, p. ej. detrás de
// un borrado viejo de otra pestaña) | 'unavailable' | 'error'.
export function clearWalletConnectStore({ idb = typeof indexedDB !== 'undefined' ? indexedDB : null, timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    let done = false
    const finish = (result) => {
      if (!done) {
        done = true
        resolve(result)
      }
    }
    if (!idb) {
      finish('unavailable')
      return
    }
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    try {
      const req = idb.open(WC_DB)
      req.onupgradeneeded = () => {
        // Base inexistente: se crea igual que idb-keyval (mismo almacén) para
        // que WalletConnect la pueda usar después.
        try {
          const db = req.result
          if (!db.objectStoreNames.contains(WC_STORE)) db.createObjectStore(WC_STORE)
        } catch {
          // ignorar
        }
      }
      req.onerror = () => {
        clearTimeout(timer)
        finish('error')
      }
      req.onsuccess = () => {
        const db = req.result
        // Si algún día alguien pide cambiar la versión, no la bloqueamos.
        db.onversionchange = () => db.close()
        if (done) {
          db.close()
          return
        }
        try {
          if (!db.objectStoreNames.contains(WC_STORE)) {
            db.close()
            clearTimeout(timer)
            finish('cleared')
            return
          }
          const tx = db.transaction(WC_STORE, 'readwrite')
          tx.objectStore(WC_STORE).clear()
          tx.oncomplete = () => {
            db.close()
            clearTimeout(timer)
            finish('cleared')
          }
          tx.onerror = tx.onabort = () => {
            db.close()
            clearTimeout(timer)
            finish('error')
          }
        } catch {
          db.close()
          clearTimeout(timer)
          finish('error')
        }
      }
    } catch {
      clearTimeout(timer)
      finish('error')
    }
  })
}

// ¿Se puede abrir la base de WalletConnect ahora? 'ok' | 'blocked' (la apertura
// no termina: hay un borrado pendiente, normalmente de otra pestaña con una
// versión vieja de FoxySwap) | 'unavailable' | 'error'.
export function probeWalletConnectStorage({ idb = typeof indexedDB !== 'undefined' ? indexedDB : null, timeoutMs = 2500 } = {}) {
  return new Promise((resolve) => {
    let done = false
    const finish = (r) => {
      if (!done) {
        done = true
        resolve(r)
      }
    }
    if (!idb) {
      finish('unavailable')
      return
    }
    const timer = setTimeout(() => finish('blocked'), timeoutMs)
    try {
      const req = idb.open(WC_DB)
      req.onupgradeneeded = () => {
        try {
          const db = req.result
          if (!db.objectStoreNames.contains(WC_STORE)) db.createObjectStore(WC_STORE)
        } catch {
          // ignorar
        }
      }
      req.onsuccess = () => {
        try { req.result.close() } catch { /* ignorar */ }
        clearTimeout(timer)
        finish('ok')
      }
      req.onerror = () => {
        clearTimeout(timer)
        finish('error')
      }
    } catch {
      clearTimeout(timer)
      finish('error')
    }
  })
}

// Lee (solo lectura) las sesiones WalletConnect guardadas en IndexedDB por
// CUALQUIER pestaña. Devuelve [{ topic, expiry }] o null si no se pudo leer.
// Sirve para saber si otra pestaña ya recibió la aprobación de la billetera.
export const WC_SESSION_KEY = 'wc@2:client:0.3:session'
export function readStoredWalletConnectSessions({ idb = typeof indexedDB !== 'undefined' ? indexedDB : null, timeoutMs = 2000 } = {}) {
  return new Promise((resolve) => {
    let done = false
    const finish = (r) => {
      if (!done) {
        done = true
        resolve(r)
      }
    }
    if (!idb) {
      finish(null)
      return
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    try {
      const req = idb.open(WC_DB)
      req.onupgradeneeded = () => {
        try {
          const db = req.result
          if (!db.objectStoreNames.contains(WC_STORE)) db.createObjectStore(WC_STORE)
        } catch {
          // ignorar
        }
      }
      req.onerror = () => {
        clearTimeout(timer)
        finish(null)
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => db.close()
        try {
          if (!db.objectStoreNames.contains(WC_STORE)) {
            db.close()
            clearTimeout(timer)
            finish([])
            return
          }
          const tx = db.transaction(WC_STORE, 'readonly')
          const get = tx.objectStore(WC_STORE).get(WC_SESSION_KEY)
          tx.oncomplete = () => {
            db.close()
            clearTimeout(timer)
            finish(parseStoredSessions(get.result))
          }
          tx.onerror = tx.onabort = () => {
            db.close()
            clearTimeout(timer)
            finish(null)
          }
        } catch {
          db.close()
          clearTimeout(timer)
          finish(null)
        }
      }
    } catch {
      clearTimeout(timer)
      finish(null)
    }
  })
}

export function parseStoredSessions(raw) {
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!Array.isArray(list)) return []
    return list
      .filter((x) => x && typeof x.topic === 'string')
      .map((x) => ({ topic: x.topic, expiry: Number(x.expiry) || 0 }))
  } catch {
    return []
  }
}

// Borra sesiones y emparejamientos guardados en memoria y en IndexedDB.
// `provider` es el EthereumProvider de WalletConnect (opcional).
export async function clearStaleWalletConnectData(provider) {
  const client = provider?.signer?.client
  if (client) {
    try {
      for (const session of client.session?.getAll?.() ?? []) {
        await withTimeout(Promise.resolve(client.session.delete(session.topic, { message: 'cleared', code: 6000 })), 2000)
      }
    } catch {
      // ignorar
    }
    try {
      for (const pairing of client.pairing?.getAll?.() ?? []) {
        await withTimeout(Promise.resolve(client.core.pairing.pairings.delete(pairing.topic, { message: 'cleared', code: 6000 })), 2000)
      }
    } catch {
      // ignorar
    }
    try {
      provider.signer.session = undefined
    } catch {
      // ignorar
    }
  }
  await clearWalletConnectStore()
  if (typeof localStorage !== 'undefined') clearLocalStorageKeys(localStorage)
}

// Para el arranque (ver walletConnectResume.guardWalletSession): vacía el
// almacén, NUNCA borra la base (borrarla bloquea WalletConnect en todas las
// pestañas). Se mantiene el nombre por compatibilidad.
export function deleteWalletConnectDatabase() {
  return clearWalletConnectStore()
}

export function clearWalletConnectLocalKeys(storage) {
  const removed = []
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && (key.startsWith('wc@2:') || key.startsWith('wc_'))) removed.push(key)
    }
    removed.forEach((key) => storage.removeItem(key))
  } catch {
    // almacenamiento no disponible
  }
  return removed
}
