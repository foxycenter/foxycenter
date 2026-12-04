// Limpieza de datos viejos de WalletConnect (emparejamientos y sesiones
// guardadas) sin pasar por el relay. Las funciones internas de WalletConnect
// que borran sesiones/emparejamientos esperan respuesta del relay y pueden
// quedarse colgadas si el websocket no conecta.

export const WC_RETRY_KEY = 'foxyswap.wc.uriRetry'
const WC_DB = 'WALLET_CONNECT_V2_INDEXED_DB'

function deleteDatabase(name, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        resolve()
      }
    }
    try {
      const req = indexedDB.deleteDatabase(name)
      req.onsuccess = finish
      req.onerror = finish
      req.onblocked = finish
    } catch {
      finish()
    }
    setTimeout(finish, timeoutMs)
  })
}

function clearLocalStorageKeys(storage) {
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
  if (typeof indexedDB !== 'undefined') await deleteDatabase(WC_DB)
  if (typeof localStorage !== 'undefined') clearLocalStorageKeys(localStorage)
}
