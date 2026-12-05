import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maxUint256 } from 'viem'
import { NATIVE_TOKEN_SENTINEL } from '@silentswap/sdk'
import { allowanceRequirement, approveExactIfNeeded } from './allowance.js'

const ME = '0xF104000000000000000000000000000000001F81'
const BSC_USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'
const SPENDER = '0xCcDD200000000000000000000000000005f8E7eA1D'

const BSC = { id: 56, name: 'BNB Smart Chain' }
const ETH = { id: 1, name: 'Ethereum' }
const resolveChain = (id) => ({ 1: ETH, 56: BSC })[id] ?? null

const crossChain = {
  privacy: true,
  amount: '101552250000000000000',
  deposit: { to: SPENDER, chainId: 56, data: '0x1234' },
  bridge: { sourceToken: BSC_USDC, sourceChainId: 56, sourceAmount: '101552250000000000000' },
}

test('requisito igual al del SDK: cadena cruzada usa token/monto de origen y deposit.to', () => {
  assert.deepEqual(allowanceRequirement(crossChain), {
    token: BSC_USDC,
    spender: SPENDER,
    chainId: 56,
    amount: 101552250000000000000n,
  })
})

test('misma cadena usa USDC del gateway', () => {
  const q = { privacy: true, amount: '20000000', usdc: BSC_USDC, gateway: SPENDER, deposit: { to: SPENDER, chainId: 8453 } }
  assert.deepEqual(allowanceRequirement(q), { token: BSC_USDC, spender: SPENDER, chainId: 8453, amount: 20000000n })
})

test('sin aprobación: nativo, BTC, Simple Bridge', () => {
  assert.equal(allowanceRequirement({ ...crossChain, bridge: { ...crossChain.bridge, sourceToken: NATIVE_TOKEN_SENTINEL } }), null)
  assert.equal(allowanceRequirement({ privacy: true, deposit: { type: 'utxo' } }), null)
  assert.equal(allowanceRequirement({ privacy: false, approveStep: {} }), null)
})

function fakes(initialAllowance) {
  let allowance = initialAllowance
  const writes = []
  const walletClient = {
    account: { address: ME },
    async writeContract(args) {
      writes.push(args)
      allowance = args.args[1]
      return `0xhash${writes.length}`
    },
  }
  const publicClient = {
    async readContract() {
      return allowance
    },
    async waitForTransactionReceipt() {
      return { status: 'success' }
    },
  }
  return { walletClient, publicClient, writes }
}

test('aprueba exactamente el monto, nunca ilimitado', async () => {
  const { walletClient, publicClient, writes } = fakes(0n)
  const r = await approveExactIfNeeded({ quote: crossChain, walletClient, publicClient, resolveChain })
  assert.equal(r.approved, true)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].functionName, 'approve')
  assert.equal(writes[0].args[0], SPENDER)
  assert.equal(writes[0].args[1], 101552250000000000000n)
  assert.notEqual(writes[0].args[1], maxUint256)
})

test('la aprobación usa la red de origen (BNB) aunque walletClient.chain sea Ethereum', async () => {
  const { walletClient, publicClient, writes } = fakes(0n)
  walletClient.chain = ETH // cliente desactualizado: el error original
  await approveExactIfNeeded({ quote: crossChain, walletClient, publicClient, resolveChain })
  assert.equal(writes[0].chain.id, 56)
  assert.notEqual(writes[0].chain.id, 1)
})

test('sin red conocida para el token no firma nada', async () => {
  const { walletClient, publicClient, writes } = fakes(0n)
  await assert.rejects(approveExactIfNeeded({ quote: crossChain, walletClient, publicClient, resolveChain: () => null }))
  await assert.rejects(approveExactIfNeeded({ quote: crossChain, walletClient, publicClient, resolveChain: () => ETH }))
  assert.equal(writes.length, 0)
})

test('si ya alcanza, no pide aprobación', async () => {
  const { walletClient, publicClient, writes } = fakes(200000000000000000000n)
  const r = await approveExactIfNeeded({ quote: crossChain, walletClient, publicClient, resolveChain })
  assert.equal(r.approved, false)
  assert.equal(writes.length, 0)
})

test('asignación previa insuficiente: primero a cero y luego el monto exacto', async () => {
  const { walletClient, publicClient, writes } = fakes(5n)
  await approveExactIfNeeded({ quote: crossChain, walletClient, publicClient, resolveChain })
  assert.deepEqual(writes.map((w) => w.args[1]), [0n, 101552250000000000000n])
})
