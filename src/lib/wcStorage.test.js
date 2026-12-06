import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WC_DB, WC_STORE, clearWalletConnectStore, probeWalletConnectStorage, deleteWalletConnectDatabase } from './wcStorage.js'

const here = dirname(fileURLToPath(import.meta.url))

// IndexedDB mínima: open() responde (o se queda en cola si `stuck`), registra
// llamadas y falla la prueba si alguien pide deleteDatabase.
function fakeIdb({ stuck = false, exists = true } = {}) {
  const calls = { open: [], cleared: 0, deleted: 0, closed: 0, created: [] }
  const stores = new Set(exists ? [WC_STORE] : [])
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { stores.add(n); calls.created.push(n) },
    transaction(name, mode) {
      assert.equal(name, WC_STORE)
      assert.equal(mode, 'readwrite')
      const tx = {
        objectStore: () => ({ clear: () => { calls.cleared += 1; setTimeout(() => tx.oncomplete?.(), 0) } }),
      }
      return tx
    },
    close: () => { calls.closed += 1 },
  }
  return {
    calls,
    deleteDatabase() { calls.deleted += 1; throw new Error('deleteDatabase no debe usarse') },
    open(name) {
      calls.open.push(name)
      const req = { result: db }
      if (!stuck) {
        setTimeout(() => {
          if (!exists) req.onupgradeneeded?.()
          req.onsuccess?.()
        }, 0)
      }
      return req
    },
  }
}

test('clearWalletConnectStore vacía el almacén sin borrar la base', async () => {
  const idb = fakeIdb()
  assert.equal(await clearWalletConnectStore({ idb }), 'cleared')
  assert.deepEqual(idb.calls.open, [WC_DB])
  assert.equal(idb.calls.cleared, 1)
  assert.equal(idb.calls.deleted, 0)
  assert.equal(idb.calls.closed, 1, 'cierra su conexión: no bloquea a nadie')
})

test('clearWalletConnectStore crea el almacén igual que idb-keyval si la base no existe', async () => {
  const idb = fakeIdb({ exists: false })
  assert.equal(await clearWalletConnectStore({ idb }), 'cleared')
  assert.deepEqual(idb.calls.created, [WC_STORE])
  assert.equal(idb.calls.deleted, 0)
})

test('clearWalletConnectStore no se queda esperando si la base está en cola', async () => {
  const idb = fakeIdb({ stuck: true })
  const t = Date.now()
  assert.equal(await clearWalletConnectStore({ idb, timeoutMs: 50 }), 'timeout')
  assert.ok(Date.now() - t < 1000)
  assert.equal(idb.calls.deleted, 0)
})

test('clearWalletConnectStore sin IndexedDB no falla', async () => {
  assert.equal(await clearWalletConnectStore({ idb: null }), 'unavailable')
})

test('probeWalletConnectStorage detecta la base bloqueada', async () => {
  assert.equal(await probeWalletConnectStorage({ idb: fakeIdb() }), 'ok')
  assert.equal(await probeWalletConnectStorage({ idb: fakeIdb({ stuck: true }), timeoutMs: 50 }), 'blocked')
  assert.equal(await probeWalletConnectStorage({ idb: null }), 'unavailable')
})

test('deleteWalletConnectDatabase (arranque) ya no borra la base', async () => {
  const prev = globalThis.indexedDB
  const idb = fakeIdb()
  globalThis.indexedDB = idb
  try {
    assert.equal(await deleteWalletConnectDatabase(), 'cleared')
    assert.equal(idb.calls.deleted, 0)
  } finally {
    globalThis.indexedDB = prev
  }
})

test('ningún archivo de src borra una base IndexedDB (bloquea WalletConnect en otras pestañas)', () => {
  const root = join(here, '..')
  const files = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(js|jsx)$/.test(e.name) && !/\.test\.js$/.test(e.name)) files.push(p)
    }
  }
  walk(root)
  for (const f of files) {
    assert.ok(!/\.deleteDatabase\s*\(/.test(readFileSync(f, 'utf8')), `${f} usa deleteDatabase`)
  }
})

test('al conectar, «Reintentar» se arma antes de esperar al proveedor', () => {
  const src = readFileSync(join(here, '../components/WalletSheet.jsx'), 'utf8')
  const start = src.indexOf('async function beginWalletConnectPairing')
  assert.ok(start > 0)
  const body = src.slice(start, src.indexOf('function startWalletConnect', start))
  const arm = body.indexOf('armUriTimeout(wallet)')
  const firstAwait = body.indexOf('await ')
  assert.ok(arm > 0 && firstAwait > 0 && arm < firstAwait, 'armUriTimeout debe ir antes del primer await')
  assert.match(body, /withTimeout\(wcConnector\?\.getProvider\?\.\(\), PROVIDER_WAIT_MS\)/)
})

test('«Reintentar» no espera indefinidamente al proveedor', () => {
  const src = readFileSync(join(here, '../components/WalletSheet.jsx'), 'utf8')
  const start = src.indexOf('async function retryWalletConnectAfterTimeout')
  const body = src.slice(start, src.indexOf('function armUriTimeout', start))
  assert.ok(!/await wcConnector\?\.getProvider/.test(body))
  assert.match(body, /withTimeout\(/)
  assert.match(body, /window\.location\.reload\(\)/)
})
