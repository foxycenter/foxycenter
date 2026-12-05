import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WalletChainError, ensureWalletOnChain } from './walletChain.js'
import { translateError } from './errors.js'

function deps({ walletChain, switchTo }) {
  const calls = { switched: [], clients: [] }
  let chain = walletChain
  return {
    calls,
    getWalletChainId: async () => chain,
    switchChain: async ({ chainId }) => {
      calls.switched.push(chainId)
      if (switchTo === 'fail') throw Object.assign(new Error('Unrecognized chain'), { code: 4902 })
      if (switchTo === 'reject') throw Object.assign(new Error('User rejected'), { code: 4001 })
      if (switchTo !== 'ignore') chain = chainId
    },
    getClient: async ({ chainId }) => {
      calls.clients.push(chainId)
      return { chain: { id: chainId } }
    },
  }
}

test('billetera ya en BNB (56): sin cambio de red y cliente de BNB, nunca Ethereum', async () => {
  const d = deps({ walletChain: 56 })
  const client = await ensureWalletOnChain(56, d)
  assert.deepEqual(d.calls.switched, [])
  assert.deepEqual(d.calls.clients, [56])
  assert.equal(client.chain.id, 56)
})

test('billetera en otra red: cambia a la red de origen antes de crear el cliente', async () => {
  const d = deps({ walletChain: 8453 })
  const client = await ensureWalletOnChain(56, d)
  assert.deepEqual(d.calls.switched, [56])
  assert.equal(client.chain.id, 56)
})

test('solo apunta a Ethereum si el origen es Ethereum', async () => {
  const d = deps({ walletChain: 56 })
  const client = await ensureWalletOnChain(1, d)
  assert.deepEqual(d.calls.switched, [1])
  assert.equal(client.chain.id, 1)
})

test('si el cambio falla o la billetera no cambia, error claro y sin cliente', async () => {
  const failing = deps({ walletChain: 1, switchTo: 'fail' })
  await assert.rejects(ensureWalletOnChain(56, failing), (e) => e instanceof WalletChainError && e.code === 'switch-failed')
  const ignoring = deps({ walletChain: 1, switchTo: 'ignore' })
  await assert.rejects(ensureWalletOnChain(56, ignoring), (e) => e.code === 'still-wrong-chain')
  assert.deepEqual(ignoring.calls.clients, [])
  const rejected = deps({ walletChain: 1, switchTo: 'reject' })
  await assert.rejects(ensureWalletOnChain(56, rejected), (e) => e.code === 4001)
})

test('errores de red en español, sin inglés crudo', () => {
  const raw = new Error('The current chain of the wallet (id: 56) does not match the target chain for the transaction (id: 1 – Ethereum).')
  assert.match(translateError(raw), /red distinta/)
  assert.match(translateError(new WalletChainError('switch-failed', 56, 'x')), /cambiar la red/)
  assert.match(translateError(Object.assign(new Error('x'), { code: -32002 })), /solicitud abierta/)
  const unknown = translateError(new Error('Some weird English failure'))
  assert.doesNotMatch(unknown, /weird English/)
  assert.match(unknown, /error inesperado/)
})
