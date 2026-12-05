import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CANCELLED_MESSAGE, WALLET_CANCEL_MESSAGE, WALLET_TIMEOUT_MESSAGE, isUserRejection, translateError } from './errors.js'
import { WalletWaitCancelled, WalletWaitTimeout, createWalletWait } from './walletWait.js'

const rej = (props) => Object.assign(new Error(props.message ?? 'x'), props)

test('rechazo del usuario: todas las variantes conocidas dan el mismo mensaje en español', () => {
  const variants = [
    rej({ code: 4001, message: 'User rejected the request.' }),
    rej({ code: 5000, message: 'User rejected' }),
    rej({ code: 'ACTION_REJECTED', message: 'user rejected action' }),
    rej({ name: 'UserRejectedRequestError', message: 'x' }),
    rej({ code: -32603, message: 'Rejected by user' }),
    rej({ code: -32000, message: 'User denied transaction signature.' }),
    rej({ code: -32603, message: 'Internal JSON-RPC error. Request rejected' }),
    rej({ message: 'The user cancelled the request' }),
    rej({ message: 'Transaction was canceled' }),
    rej({ message: 'user closed the modal' }),
    rej({ message: 'Action declined' }),
    rej({ shortMessage: 'User rejected the request.', message: 'ContractFunctionExecutionError' }),
    // anidados: viem envuelve el error de la billetera en cause
    rej({ message: 'ContractFunctionExecutionError', cause: rej({ message: 'RPC failed', cause: rej({ code: 4001, message: 'x' }) }) }),
    rej({ message: 'wrapped', error: { code: 4001 } }),
    rej({ message: 'wrapped', data: { originalError: { message: 'Rejected by user' } } }),
  ]
  for (const e of variants) {
    assert.equal(isUserRejection(e), true, JSON.stringify({ code: e.code, message: e.message }))
    assert.equal(translateError(e), CANCELLED_MESSAGE)
  }
  assert.equal(CANCELLED_MESSAGE, 'Cancelaste la operación en tu billetera. No se envió nada.')
})

test('errores que NO son cancelación no se disfrazan de cancelación', () => {
  for (const e of [
    rej({ message: 'insufficient funds for gas' }),
    rej({ code: 4902, message: 'Unrecognized chain ID' }),
    rej({ code: -32002, message: 'Request already pending' }),
    rej({ message: 'execution reverted' }),
    rej({ message: 'Failed to fetch' }),
  ]) {
    assert.equal(isUserRejection(e), false, e.message)
    assert.notEqual(translateError(e), CANCELLED_MESSAGE)
  }
  assert.equal(isUserRejection(null), false)
  assert.equal(isUserRejection('algo'), false)
})

test('mensajes propios de cancelar la espera y de tiempo agotado', () => {
  assert.equal(translateError(new WalletWaitCancelled()), WALLET_CANCEL_MESSAGE)
  assert.equal(translateError(new WalletWaitTimeout(180000)), WALLET_TIMEOUT_MESSAGE)
  assert.match(WALLET_TIMEOUT_MESSAGE, /3 minutos/)
})

test('espera de billetera: una promesa que nunca responde termina al cancelar', async () => {
  const wait = createWalletWait({ timeoutMs: 60_000 })
  const never = new Promise(() => {})
  const p = wait.run(() => never)
  wait.cancel()
  await assert.rejects(p, (e) => e instanceof WalletWaitCancelled)
  assert.equal(wait.aborted, true)
})

test('espera de billetera: tras cancelar, nada más del intento arranca (no sigue al siguiente paso)', async () => {
  const wait = createWalletWait({ timeoutMs: 60_000 })
  let step2 = 0
  const flow = (async () => {
    await wait.run(() => new Promise(() => {})) // el permiso de Trust: nunca responde
    step2 += 1 // placeOrder
    await wait.run(() => { step2 += 10; return 1 })
  })()
  wait.cancel()
  await assert.rejects(flow, (e) => e.code === 'wallet_wait_cancelled')
  assert.equal(step2, 0)
  await assert.rejects(wait.run(() => { step2 += 1; return 1 }), (e) => e instanceof WalletWaitCancelled)
  assert.equal(step2, 0, 'ni siquiera se llama a la función')
})

test('espera de billetera: una respuesta tardía después de cancelar se descarta', async () => {
  const wait = createWalletWait({ timeoutMs: 60_000 })
  let resolveLate
  const late = new Promise((r) => { resolveLate = r })
  const p = wait.run(() => late)
  wait.cancel()
  await assert.rejects(p, (e) => e instanceof WalletWaitCancelled)
  resolveLate('0xhash') // la billetera responde tarde
  await new Promise((r) => setTimeout(r, 5))
  // sin efectos: la promesa ya terminó con la cancelación
  await assert.rejects(p, (e) => e instanceof WalletWaitCancelled)
})

test('espera de billetera: un rechazo tardío después de cancelar no genera errores sueltos', async () => {
  const wait = createWalletWait({ timeoutMs: 60_000 })
  let rejectLate
  const late = new Promise((_, r) => { rejectLate = r })
  const p = wait.run(() => late)
  wait.cancel()
  await assert.rejects(p)
  rejectLate(new Error('User rejected'))
  await new Promise((r) => setTimeout(r, 5)) // si hubiera rechazo sin manejar, node:test fallaría
})

test('espera de billetera: tope de tiempo con temporizador falso', async () => {
  const timers = []
  const wait = createWalletWait({
    timeoutMs: 180_000,
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t },
    clearTimer: (t) => { t.cleared = true },
  })
  const p = wait.run(() => new Promise(() => {}))
  assert.equal(timers.at(-1).ms, 180_000)
  timers.at(-1).fn() // pasan los 3 minutos
  await assert.rejects(p, (e) => e instanceof WalletWaitTimeout && e.timeoutMs === 180_000)
  assert.equal(wait.timedOut, true)
  // y no se puede seguir usando este intento
  await assert.rejects(wait.run(() => 1), (e) => e instanceof WalletWaitTimeout)
})

test('espera de billetera: el progreso real (touch) reinicia el reloj', async () => {
  const timers = []
  const wait = createWalletWait({
    timeoutMs: 1000,
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t },
    clearTimer: (t) => { t.cleared = true },
  })
  let touch
  let done
  const p = wait.run((h) => { touch = h.touch; return new Promise((r) => { done = r }) })
  const first = timers.at(-1)
  touch()
  assert.equal(first.cleared, true)
  assert.notEqual(timers.at(-1), first)
  done('ok')
  assert.equal(await p, 'ok')
  assert.equal(timers.at(-1).cleared, true)
})

test('espera de billetera: éxito y error normales pasan tal cual', async () => {
  const wait = createWalletWait({ timeoutMs: 60_000 })
  assert.equal(await wait.run(() => 5), 5)
  const err = rej({ code: 4001, message: 'User rejected' })
  await assert.rejects(wait.run(() => Promise.reject(err)), (e) => e === err)
  await assert.rejects(wait.run(() => { throw err }), (e) => e === err)
  assert.equal(wait.aborted, false)
})
