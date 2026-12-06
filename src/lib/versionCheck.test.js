import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  RELOAD_GUARD_KEY,
  createVersionWatcher,
  decideVersionAction,
  fetchServerVersion,
  parseVersionPayload,
  versionBusyLevel,
  WALLET_REQUEST_BUSY_MS,
} from './versionCheck.js'
import { resolveBuildId, versionJson } from '../../scripts/buildId.mjs'

function store(initial = {}) {
  const m = new Map(Object.entries(initial))
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
}

test('decide: misma versión, sin datos o dev => skip', () => {
  assert.equal(decideVersionAction({ current: 'a', server: 'a' }).action, 'skip')
  assert.equal(decideVersionAction({ current: 'a', server: null }).action, 'skip')
  assert.equal(decideVersionAction({ current: 'dev', server: 'b' }).action, 'skip')
})

test('decide: versión distinta y libre => reload; ocupada => banner', () => {
  assert.equal(decideVersionAction({ current: 'a', server: 'b', busy: false }).action, 'reload')
  assert.equal(decideVersionAction({ current: 'a', server: 'b', busy: true }).action, 'banner')
})

test('decide: ya se recargó para esa versión => skip (sin bucles)', () => {
  assert.equal(decideVersionAction({ current: 'a', server: 'b', reloadedFor: 'b' }).action, 'skip')
  assert.equal(decideVersionAction({ current: 'a', server: 'b', busy: true, reloadedFor: 'b' }).action, 'skip')
  // otra versión más nueva sí recarga
  assert.equal(decideVersionAction({ current: 'a', server: 'c', reloadedFor: 'b' }).action, 'reload')
})

test('parseVersionPayload valida el formato', () => {
  assert.equal(parseVersionPayload({ version: '0845396.abc' }), '0845396.abc')
  for (const bad of [null, {}, { version: '' }, { version: 5 }, { version: '<html>' }, { version: 'a'.repeat(80) }]) {
    assert.equal(parseVersionPayload(bad), null)
  }
})

test('versionBusyLevel: firma, aprobación, orden, petición reciente, conexión => hard', () => {
  const now = 1_800_000_000_000
  assert.equal(versionBusyLevel({ now }), 'none')
  assert.equal(versionBusyLevel({ now, placing: true }), 'hard')
  assert.equal(versionBusyLevel({ now, orderPending: true }), 'hard')
  assert.equal(versionBusyLevel({ now, pairingActive: true }), 'hard')
  assert.equal(versionBusyLevel({ now, walletSheetOpen: true }), 'hard')
  assert.equal(versionBusyLevel({ now, walletStatus: 'connecting' }), 'hard')
  assert.equal(versionBusyLevel({ now, walletStatus: 'connected' }), 'none')
  assert.equal(versionBusyLevel({ now, walletRequestAt: now - 10_000 }), 'hard')
  assert.equal(versionBusyLevel({ now, walletRequestAt: now - WALLET_REQUEST_BUSY_MS - 1 }), 'none')
})

test('versionBusyLevel: revisando cotización, cotizando o escribiendo => soft', () => {
  assert.equal(versionBusyLevel({ step: 'review' }), 'soft')
  assert.equal(versionBusyLevel({ quoting: true }), 'soft')
  assert.equal(versionBusyLevel({ typing: true }), 'soft')
  assert.equal(versionBusyLevel({ step: 'tracking' }), 'none')
})

function harness({ server = 'new', busy = 'none', storage = store(), current = 'old' } = {}) {
  const h = { triggers: [], reloads: 0, saved: 0, banners: 0, logs: [], busy, server, t: 0 }
  h.w = createVersionWatcher({
    current,
    storage,
    now: () => h.t,
    fetchVersion: async () => h.server,
    getBusy: (t) => { h.triggers.push(t); return h.busy },
    saveBeforeReload: () => { h.saved += 1 },
    reload: () => { h.reloads += 1 },
    onBanner: () => { h.banners += 1 },
    log: (d) => h.logs.push(d),
  })
  h.storage = storage
  return h
}

test('watcher: libre => guarda el formulario, anota la guarda y recarga una vez', async () => {
  const h = harness()
  assert.equal(await h.w.check('visible'), 'reload')
  assert.equal(h.reloads, 1)
  assert.equal(h.saved, 1)
  assert.equal(h.storage.getItem(RELOAD_GUARD_KEY), 'new')
  assert.deepEqual(h.logs[0], { current: 'old', server: 'new', action: 'reload', why: 'new-version', via: 'visible' })
  // la «misma pestaña» sigue con el bundle viejo (CDN lenta): no recarga otra vez
  h.t += 60_000
  assert.equal(await h.w.check('interval'), 'skip')
  assert.equal(h.reloads, 1)
})

test('watcher: ocupada => aviso, sin recargar; al terminar, recarga', async () => {
  const h = harness({ busy: 'hard' })
  assert.equal(await h.w.check('visible'), 'banner')
  assert.equal(h.reloads, 0)
  assert.equal(h.saved, 0)
  assert.equal(h.banners, 1)
  assert.equal(h.logs[0].action, 'banner')
  // sigue ocupada: no pasa nada
  assert.equal(h.w.notifyIdle(), null)
  assert.equal(h.reloads, 0)
  h.busy = 'none'
  assert.equal(h.w.notifyIdle(), 'reload')
  assert.equal(h.reloads, 1)
  assert.equal(h.saved, 1)
})

test('watcher: soft => aviso; el toque del usuario recarga, pero con hard no', async () => {
  const h = harness({ busy: 'soft' })
  await h.w.check('visible')
  assert.equal(h.banners, 1)
  assert.equal(h.w.notifyIdle(), null)
  h.busy = 'hard'
  assert.equal(h.w.apply(), false)
  assert.equal(h.reloads, 0)
  h.busy = 'soft'
  assert.equal(h.w.apply(), true)
  assert.equal(h.reloads, 1)
})

test('watcher: misma versión => skip; error de red => silencio', async () => {
  const same = harness({ server: 'old' })
  assert.equal(await same.w.check('load'), 'skip')
  assert.equal(same.reloads, 0)
  assert.equal(same.logs[0].action, 'skip')
  const down = harness({ server: null })
  assert.equal(await down.w.check('load'), 'skip')
  assert.equal(down.logs.length, 0)
  const boom = createVersionWatcher({ current: 'a', fetchVersion: async () => { throw new Error('x') } })
  assert.equal(await boom.check(), 'skip')
})

test('watcher: no repite el mismo registro y respeta el intervalo mínimo', async () => {
  const h = harness({ server: 'old' })
  await h.w.check('a')
  h.t += 100
  assert.equal(await h.w.check('b'), 'skip') // < minGap: ni siquiera consulta
  h.t += 60_000
  await h.w.check('c')
  assert.equal(h.logs.length, 1) // mismo resultado: una sola línea de diag
})

test('watcher: sin sessionStorage no recarga a ciegas (aviso en su lugar)', async () => {
  const broken = { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: () => {} }
  const h = harness({ storage: broken })
  assert.equal(await h.w.check('visible'), 'banner')
  assert.equal(h.reloads, 0)
})

test('fetchServerVersion: acepta JSON y rechaza HTML del fallback SPA, 404 y red caída', async () => {
  const res = (body, { ok = true, type = 'application/json' } = {}) => async () => ({
    ok,
    headers: { get: () => type },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  })
  assert.equal(await fetchServerVersion({ fetchImpl: res({ version: 'v1' }) }), 'v1')
  assert.equal(await fetchServerVersion({ fetchImpl: res('<html>', { type: 'text/html' }) }), null)
  assert.equal(await fetchServerVersion({ fetchImpl: res({ version: 'v1' }, { ok: false }) }), null)
  assert.equal(await fetchServerVersion({ fetchImpl: async () => { throw new TypeError('offline') } }), null)
  assert.equal(await fetchServerVersion({ fetchImpl: async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => { throw new Error('bad json') } }) }), null)
  let seen
  await fetchServerVersion({ fetchImpl: async (u, o) => { seen = { u, o }; return { ok: false } }, now: () => 5 })
  assert.equal(seen.u, '/version.json?_=5')
  assert.equal(seen.o.cache, 'no-store')
})

test('resolveBuildId / versionJson: sha + hora, sin secretos', () => {
  const id = resolveBuildId({ env: { COMMIT_REF: '0845396a0f8a4da929103ff215d8ffdc364b625f' }, now: 1_800_000_000_000 })
  assert.match(id, /^0845396\.[0-9a-z]+$/)
  assert.equal(resolveBuildId({ env: { FOXYSWAP_BUILD_ID: 'v 1/2' } }), 'v12')
  assert.equal(resolveBuildId({ env: {}, gitSha: '', now: 1000 }).startsWith('t') || /^[0-9a-f]{7}\./.test(resolveBuildId({ env: {}, now: 1000 })), true)
  const j = JSON.parse(versionJson(id, 0))
  assert.deepEqual(Object.keys(j).sort(), ['builtAt', 'version'])
  assert.equal(parseVersionPayload(j), id)
})

test('netlify.toml: /version.json y index.html sin caché, y sin fallback SPA', () => {
  const toml = readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8')
  const block = (path) => toml.split('[[headers]]').find((b) => b.includes(`for = "${path}"`)) ?? ''
  assert.match(block('/version.json'), /no-store/)
  assert.match(block('/index.html'), /no-cache/)
  assert.match(block('/'), /no-cache/)
  assert.doesNotMatch(toml, /\/\*"?\s*\n?\s*to\s*=\s*"\/index\.html"/)
  assert.doesNotMatch(toml, /\[\[redirects\]\]/)
})

test('watcher: el disparador llega a getBusy (visible, interval, idle, tap)', async () => {
  const h = harness({ busy: 'soft' })
  await h.w.check('interval')
  h.busy = 'none'
  h.w.notifyIdle()
  assert.equal(h.triggers[0], 'interval')
  assert.ok(h.triggers.slice(1).every((t) => t === 'idle'))
})
