import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approveExactIfNeeded } from './allowance.js'
import { InsufficientBalanceError, balanceRequirement, checkSourceBalance, insufficientBalanceMessage } from './balanceCheck.js'
import { CANCELLED_MESSAGE, translateError } from './errors.js'
import { WALLET_SILENCE_MS, WalletWaitCancelled, createWalletWait, shouldWatchSilence, watchWalletSilence } from './walletWait.js'

// Ventana, documento y temporizadores falsos controlables a mano.
function env({ focused = true } = {}) {
  const handlers = { win: {}, doc: {} }
  const add = (bag) => (type, fn) => { (bag[type] ??= new Set()).add(fn) }
  const rem = (bag) => (type, fn) => { bag[type]?.delete(fn) }
  const e = {
    focused,
    visibility: 'visible',
    timers: [],
    win: { addEventListener: add(handlers.win), removeEventListener: rem(handlers.win) },
    doc: {
      get visibilityState() { return e.visibility },
      hasFocus: () => e.focused,
      addEventListener: add(handlers.doc),
      removeEventListener: rem(handlers.doc),
    },
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; e.timers.push(t); return t },
    clearTimer: (t) => { t.cleared = true },
    emit(target, type) { [...(handlers[target][type] ?? [])].forEach((f) => f()) },
    blur() { e.focused = false; e.emit('win', 'blur') },
    focus() { e.focused = true; e.emit('win', 'focus') },
    hide() { e.visibility = 'hidden'; e.emit('doc', 'visibilitychange') },
    show() { e.visibility = 'visible'; e.emit('doc', 'visibilitychange') },
    live: () => e.timers.filter((t) => !t.cleared),
    listeners: () => Object.values(handlers.win).concat(Object.values(handlers.doc)).reduce((n, set) => n + set.size, 0),
  }
  return e
}
const watch = (e, extra = {}) => watchWalletSilence({ win: e.win, doc: e.doc, setTimer: e.setTimer, clearTimer: e.clearTimer, ...extra })

test('ventana de la billetera cerrada: al volver el foco y pasar ~12 s sin respuesta se avisa', () => {
  const e = env()
  let silent = 0
  watch(e, { onSilent: () => { silent += 1 } })
  e.blur() // se abre el popup de Trust
  assert.equal(e.live().length, 0)
  e.focus() // el usuario pulsó Cancelar y el popup se cerró
  assert.equal(e.live().length, 1)
  assert.equal(e.live()[0].ms, WALLET_SILENCE_MS)
  assert.ok(WALLET_SILENCE_MS >= 10_000 && WALLET_SILENCE_MS <= 15_000)
  assert.equal(silent, 0)
  e.live()[0].fn()
  assert.equal(silent, 1)
})

test('sin haber perdido el foco no se sospecha nada (no hay popup que se cerró)', () => {
  const e = env()
  let silent = 0
  watch(e, { onSilent: () => { silent += 1 } })
  e.focus()
  e.show()
  assert.equal(e.live().length, 0)
  assert.equal(silent, 0)
})

test('si el usuario vuelve a la ventana de la billetera, el aviso se cancela y se retira', () => {
  const e = env()
  let silent = 0
  let active = 0
  watch(e, { onSilent: () => { silent += 1 }, onActive: () => { active += 1 } })
  e.blur(); e.focus()
  e.blur() // volvió a la ventana emergente antes de los 12 s
  assert.equal(e.live().length, 0)
  assert.equal(silent, 0)
  e.focus(); e.live()[0].fn() // esta vez sí hay silencio
  assert.equal(silent, 1)
  e.blur() // vuelve al popup con el aviso visible
  assert.equal(active, 1)
})

test('cambio de pestaña (visibilitychange) cuenta como perder y recuperar el foco', () => {
  const e = env()
  let silent = 0
  watch(e, { onSilent: () => { silent += 1 } })
  e.hide()
  e.show()
  assert.equal(e.live().length, 1)
  e.live()[0].fn()
  assert.equal(silent, 1)
})

test('si el paso empieza con la página fuera de foco, al volver el foco corre el reloj', () => {
  const e = env({ focused: false })
  let silent = 0
  watch(e, { onSilent: () => { silent += 1 } })
  assert.equal(e.live().length, 0)
  e.focus()
  e.live()[0].fn()
  assert.equal(silent, 1)
})

test('detener el detector quita los oyentes y el temporizador', () => {
  const e = env()
  const stop = watch(e, { onSilent: () => { throw new Error('no debía avisar') } })
  e.blur(); e.focus()
  stop()
  assert.equal(e.live().length, 0)
  assert.equal(e.listeners(), 0)
})

test('sin window/document (servidor) no hace nada', () => {
  assert.doesNotThrow(() => watchWalletSilence({ win: null, doc: null })())
})

test('solo extensiones/inyectadas usan la detección; WalletConnect y Bitcoin no', () => {
  assert.equal(shouldWatchSilence({ id: 'injected', type: 'injected' }), true)
  assert.equal(shouldWatchSilence({ id: 'io.metamask', type: 'injected' }), true)
  assert.equal(shouldWatchSilence({ id: 'walletConnect', type: 'walletConnect' }), false)
  assert.equal(shouldWatchSilence({ id: 'x', type: 'walletConnect' }), false)
  assert.equal(shouldWatchSilence(null), false)
  assert.equal(shouldWatchSilence({ id: 'injected' }, true), false)
})

// Reproducción del caso de José: la extensión de Trust cierra el permiso con
// «Cancelar» y NUNCA rechaza ni resuelve la promesa de writeContract.
function mockTrustExtension() {
  let calls = 0
  return {
    get calls() { return calls },
    account: { address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' },
    writeContract() { calls += 1; return new Promise(() => {}) }, // jamás se resuelve
  }
}
const approveQuote = {
  privacy: true,
  amount: '1',
  deposit: { to: '0x4cD00E387622C35bDDB9b4c962C136462338BC31', chainId: 8453 },
  bridge: { sourceToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', sourceChainId: 8453, sourceAmount: '13664811' },
}
const approveArgs = (wallet) => ({
  quote: approveQuote,
  walletClient: wallet,
  publicClient: { readContract: async () => 0n, waitForTransactionReceipt: async () => ({ status: 'success' }) },
  resolveChain: (id) => ({ id }),
})

test('Trust extensión sin respuesta: aviso a los 12 s del foco, y Cancelar/Reintentar siguen funcionando', async () => {
  const e = env()
  const events = []
  const wait = createWalletWait({
    timeoutMs: 180_000,
    setTimer: e.setTimer,
    clearTimer: e.clearTimer,
    silence: { win: e.win, doc: e.doc, onSilent: () => events.push('silent'), onActive: () => events.push('active') },
  })
  const wallet = mockTrustExtension()
  const flow = wait.run(() => approveExactIfNeeded(approveArgs(wallet)))
  await new Promise((r) => setImmediate(r))
  assert.equal(wallet.calls, 1)
  e.blur() // popup de Trust
  e.focus() // Cancelar → popup cerrado, sin error EIP-1193
  const silenceTimer = e.live().find((t) => t.ms === WALLET_SILENCE_MS)
  assert.ok(silenceTimer)
  silenceTimer.fn()
  assert.deepEqual(events, ['silent'])
  // el usuario toca «Reintentar»/«Cancelar»: la espera termina y el aviso se retira
  wait.cancel()
  await assert.rejects(flow, (err) => err instanceof WalletWaitCancelled)
  assert.deepEqual(events, ['silent', 'active'])
  assert.equal(e.listeners(), 0)
  // el intento nuevo es independiente
  const wait2 = createWalletWait({ silence: { win: e.win, doc: e.doc }, setTimer: e.setTimer, clearTimer: e.clearTimer })
  const w2 = mockTrustExtension()
  const flow2 = wait2.run(() => approveExactIfNeeded(approveArgs(w2)))
  await new Promise((r) => setImmediate(r))
  assert.equal(w2.calls, 1)
  wait2.cancel()
  await assert.rejects(flow2)
})

test('con un rechazo normal (MetaMask) no hay aviso: el error llega al instante', async () => {
  const e = env()
  const events = []
  const wait = createWalletWait({ setTimer: e.setTimer, clearTimer: e.clearTimer, silence: { win: e.win, doc: e.doc, onSilent: () => events.push('silent') } })
  const err = Object.assign(new Error('User rejected the request.'), { code: 4001 })
  e.blur()
  await assert.rejects(wait.run(() => Promise.reject(err)), (x) => x === err)
  e.focus()
  assert.equal(e.live().filter((t) => t.ms === WALLET_SILENCE_MS).length, 0)
  assert.deepEqual(events, [])
  assert.equal(translateError(err), CANCELLED_MESSAGE)
  assert.equal(e.listeners(), 0)
})

test('watch:false (revisión de saldo) no instala el detector', async () => {
  const e = env()
  const wait = createWalletWait({ setTimer: e.setTimer, clearTimer: e.clearTimer, silence: { win: e.win, doc: e.doc } })
  const p = wait.run(() => new Promise((r) => setTimeout(() => r(1), 1)), { watch: false })
  assert.equal(e.listeners(), 0)
  assert.equal(await p, 1)
})

// ---- saldo antes de abrir la billetera ----
const ACCOUNT = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const describe = { symbol: 'USDC', decimals: 6, address: BASE_USDC, chainName: 'Base' }

test('saldo cero en Base: «Saldo insuficiente» y NO se abre la billetera', async () => {
  let reads = 0
  const publicClient = { readContract: async () => { reads += 1; return 0n } }
  await assert.rejects(
    checkSourceBalance({ quote: approveQuote, account: ACCOUNT, publicClient, describe }),
    (err) => {
      assert.ok(err instanceof InsufficientBalanceError)
      const msg = translateError(err)
      assert.match(msg, /Saldo insuficiente de USDC en Base/)
      assert.match(msg, /Necesitas 13\.664811 y tu billetera tiene 0/)
      assert.match(msg, /No se abrió la billetera/)
      return true
    },
  )
  assert.equal(reads, 1)
})

test('saldo suficiente (o justo): sigue el flujo', async () => {
  const mk = (v) => ({ readContract: async () => v })
  assert.equal((await checkSourceBalance({ quote: approveQuote, account: ACCOUNT, publicClient: mk(13_664_811n), describe })).status, 'ok')
  assert.equal((await checkSourceBalance({ quote: approveQuote, account: ACCOUNT, publicClient: mk(10n ** 12n), describe })).status, 'ok')
})

test('si el saldo no se puede leer (RPC caído o lento) NO se bloquea', async () => {
  const boom = { readContract: async () => { throw new Error('rpc down') } }
  assert.equal((await checkSourceBalance({ quote: approveQuote, account: ACCOUNT, publicClient: boom, describe })).status, 'unknown')
  const slow = { readContract: () => new Promise(() => {}) }
  assert.equal((await checkSourceBalance({ quote: approveQuote, account: ACCOUNT, publicClient: slow, describe, timeoutMs: 20 })).status, 'unknown')
  assert.equal((await checkSourceBalance({ quote: approveQuote, account: null, publicClient: boom, describe })).status, 'unknown')
})

test('moneda nativa (ETH): compara con getBalance y el monto del puente', async () => {
  const native = {
    privacy: true,
    deposit: { to: '0x4cD00E387622C35bDDB9b4c962C136462338BC31', chainId: 1, value: '5000000000000000' },
    bridge: { sourceToken: '0x0000000000000000000000000000000000000000', sourceChainId: 1, sourceAmount: '5000000000000000' },
  }
  assert.deepEqual(balanceRequirement(native), { kind: 'native', token: null, chainId: 1, amount: 5_000_000_000_000_000n })
  const d = { symbol: 'ETH', decimals: 18, address: null, chainName: 'Ethereum' }
  await assert.rejects(
    checkSourceBalance({ quote: native, account: ACCOUNT, publicClient: { getBalance: async () => 10n ** 15n }, describe: d }),
    (err) => /Saldo insuficiente de ETH en Ethereum\. Necesitas 0\.005 y tu billetera tiene 0\.001/.test(translateError(err)),
  )
  assert.equal((await checkSourceBalance({ quote: native, account: ACCOUNT, publicClient: { getBalance: async () => 10n ** 16n }, describe: d })).status, 'ok')
})

test('casos que no se entienden o no aplican: se omite (Bitcoin, cotización pública, sin depósito)', async () => {
  const pc = { readContract: async () => 0n }
  for (const q of [null, {}, { privacy: false, deposit: { to: ACCOUNT } }, { privacy: true }]) {
    assert.equal((await checkSourceBalance({ quote: q, account: ACCOUNT, publicClient: pc, describe })).status, 'skipped')
  }
})

test('si el token pedido no es el que eligió el usuario, el mensaje no inventa cifras', async () => {
  const other = { symbol: 'USDT', decimals: 6, address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', chainName: 'Base' }
  await assert.rejects(
    checkSourceBalance({ quote: approveQuote, account: ACCOUNT, publicClient: { readContract: async () => 1n }, describe: other }),
    (err) => insufficientBalanceMessage(err) === 'Saldo insuficiente en Base para este swap. No se abrió la billetera ni se envió nada.',
  )
})
