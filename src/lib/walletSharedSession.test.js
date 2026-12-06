import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OTHER_TAB_RELOAD_GAP_MS, shouldReloadForSharedSession } from './walletConnectResume.js'
import { parseStoredSessions, readStoredWalletConnectSessions, WC_SESSION_KEY, WC_STORE } from './wcStorage.js'

const here = dirname(fileURLToPath(import.meta.url))
const NOW = 1_800_000_000_000
const future = Math.floor(NOW / 1000) + 7 * 24 * 3600
const past = Math.floor(NOW / 1000) - 10

test('recarga si otra pestaña guardó una sesión vigente que esta pestaña no conoce', () => {
  assert.equal(shouldReloadForSharedSession({ stored: [{ topic: 'a', expiry: future }], knownTopics: [], now: NOW }), true)
})

test('no recarga si la sesión ya la conoce, venció o no hay ninguna', () => {
  assert.equal(shouldReloadForSharedSession({ stored: [{ topic: 'a', expiry: future }], knownTopics: ['a'], now: NOW }), false)
  assert.equal(shouldReloadForSharedSession({ stored: [{ topic: 'a', expiry: past }], knownTopics: [], now: NOW }), false)
  assert.equal(shouldReloadForSharedSession({ stored: [], knownTopics: [], now: NOW }), false)
  assert.equal(shouldReloadForSharedSession({ stored: null, knownTopics: [], now: NOW }), false)
})

test('como máximo una recarga cada 10 minutos (sin bucles)', () => {
  const stored = [{ topic: 'a', expiry: future }]
  assert.equal(shouldReloadForSharedSession({ stored, lastReloadAt: NOW - 60_000, now: NOW }), false)
  assert.equal(shouldReloadForSharedSession({ stored, lastReloadAt: NOW - OTHER_TAB_RELOAD_GAP_MS - 1, now: NOW }), true)
})

test('parseStoredSessions solo toma topic y expiry (nada más de la sesión)', () => {
  const raw = JSON.stringify([{ topic: 't1', expiry: future, namespaces: { eip155: { accounts: ['eip155:1:0xabc'] } } }, { nope: 1 }])
  assert.deepEqual(parseStoredSessions(raw), [{ topic: 't1', expiry: future }])
  assert.deepEqual(parseStoredSessions('no-json'), [])
  assert.deepEqual(parseStoredSessions(undefined), [])
})

function fakeIdb(value, { stuck = false } = {}) {
  const db = {
    objectStoreNames: { contains: (n) => n === WC_STORE },
    transaction(name, mode) {
      assert.equal(mode, 'readonly')
      const tx = {
        objectStore: () => ({ get: (k) => { const r = { result: k === WC_SESSION_KEY ? value : undefined }; setTimeout(() => tx.oncomplete?.(), 0); return r } }),
      }
      return tx
    },
    close() {},
  }
  return { open: () => { const req = { result: db }; if (!stuck) setTimeout(() => req.onsuccess?.(), 0); return req }, deleteDatabase() { throw new Error('no') } }
}

test('readStoredWalletConnectSessions lee la clave de sesiones en modo solo lectura', async () => {
  const v = JSON.stringify([{ topic: 'x', expiry: future }])
  assert.deepEqual(await readStoredWalletConnectSessions({ idb: fakeIdb(v) }), [{ topic: 'x', expiry: future }])
  assert.equal(await readStoredWalletConnectSessions({ idb: fakeIdb(v, { stuck: true }), timeoutMs: 30 }), null)
  assert.equal(await readStoredWalletConnectSessions({ idb: null }), null)
})

test('la pestaña sigue comprobando la aprobación más allá de 6 s y escucha session_connect', () => {
  const src = readFileSync(join(here, 'useWalletConnectResume.js'), 'utf8')
  assert.match(src, /POLL_FOR_MS = 90 \* 1000/)
  assert.match(src, /client\.on\('session_connect'/)
  assert.match(src, /maybeReloadForSharedSession/)
  // la recarga solo con la pestaña visible
  assert.match(src, /visibilityState !== 'visible'\) return/)
})
