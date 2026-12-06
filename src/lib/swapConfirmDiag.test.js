import test from 'node:test'
import assert from 'node:assert/strict'
import { createWalletClient, custom } from 'viem'
import { mainnet } from 'viem/chains'
import { describeErrorChain } from './errorChain.js'
import { logDiag, readDiag } from './connDiag.js'
import { payFirstNote, summarizeQuote } from './quoteSummary.js'
import { translateError } from './errors.js'

const ADDR = '0xeafd1111111111111111111111111111111fe400'.slice(0, 42)
const TOKEN = '0xb72E76cCf005313868DB7b48070901a44629da98'
const SPENDER = '0x5567954cd026cebfe486062cb75848e0f1c12e58'
const ABI = [{ type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }]

// Billetera que responde a eth_sendTransaction con un error de código no estándar
// (como hizo Trust por WalletConnect: viem lo muestra como "unknown RPC error").
async function approveWithWalletError(rpcError) {
  const client = createWalletClient({
    account: ADDR,
    chain: mainnet,
    transport: custom({
      async request({ method }) {
        if (method === 'eth_chainId') return '0x1'
        const e = new Error(rpcError.message)
        e.code = rpcError.code
        throw e
      },
    }),
  })
  try {
    await client.writeContract({ address: TOKEN, abi: ABI, functionName: 'approve', args: [SPENDER, 5_000_000_000_000n] })
  } catch (e) {
    return e
  }
  throw new Error('debía fallar')
}

function memStore() {
  const m = new Map()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }
}

test('un error de la billetera con código no estándar queda como "unknown RPC error" y su causa real aparece en el diag', async () => {
  const err = await approveWithWalletError({ code: 5100, message: 'Unsupported chains eip155:1 for session' })
  assert.equal(err.name, 'ContractFunctionExecutionError')
  assert.match(err.shortMessage, /unknown RPC error/i)
  const d = describeErrorChain(err)
  assert.equal(d.name, 'ContractFunctionExecutionError')
  const chain = [d.c1, d.c2, d.c3].filter(Boolean).join(' | ')
  assert.match(chain, /code=5100/)
  assert.match(chain, /Unsupported chains/)
})

test('el diag NO incluye direcciones ni el ID de integrador', async () => {
  const err = await approveWithWalletError({ code: 5100, message: `Unsupported ${ADDR} integratorId=abc123secret wc:topic@2?symKey=deadbeef` })
  const store = memStore()
  const d = describeErrorChain(err)
  logDiag('request-error', { stage: 'approve', ...d }, { storage: store, tab: 'tab1' })
  const raw = JSON.stringify(readDiag(store))
  assert.doesNotMatch(raw, /EAfd1111/i)
  assert.doesNotMatch(raw, new RegExp(SPENDER.slice(2, 14), 'i'))
  assert.doesNotMatch(raw, /abc123secret/)
  assert.doesNotMatch(raw, /deadbeef/)
  assert.doesNotMatch(raw, /symKey=deadbeef/)
})

test('describeErrorChain tolera valores raros', () => {
  assert.deepEqual(describeErrorChain(null), {})
  assert.equal(describeErrorChain('boom').msg, 'boom')
  const cyc = new Error('a')
  cyc.cause = cyc
  assert.ok(describeErrorChain(cyc).c1) // no entra en bucle
})

test('translateError: "unknown RPC error" ya no cae en el mensaje genérico de recargar', async () => {
  const err = await approveWithWalletError({ code: 5100, message: 'x' })
  const msg = translateError(err)
  assert.match(msg, /billetera rechazó la solicitud/)
  assert.match(msg, /No se envió nada/)
})

const quote = {
  privacy: true,
  amount: '5000000000',
  sourceInput: { amount: '5000000000000', decimals: 9, asset: 'SQGROW' },
  payoutAmount: '30000000',
  dest: { expectedDestAmount: '10600000000000000', minDestAmount: '10533970000000000', assetDecimals: 18, assetSymbol: 'ETH' },
}
const meta = {
  sourceChain: { id: 1, name: 'Ethereum' },
  sourceToken: { symbol: 'SQGROW' },
  destination: { symbol: 'ETH', chainName: 'Ethereum' },
  sourceAmount: '5000',
}

test('la nota de revisión habla de lo que PAGAS (SQGROW), no de "5000 ETH"', () => {
  const note = payFirstNote(quote, meta)
  assert.match(note, /Pagas 5000 SQGROW/)
  assert.doesNotMatch(note, /5000 ETH/)
  assert.doesNotMatch(note, /Escribiste que el destinatario reciba/)
  assert.match(summarizeQuote(quote, meta).minText, /ETH$/)
})

test('la nota usa la unidad real aunque el usuario haya tecleado dólares', () => {
  const note = payFirstNote(quote, { ...meta, sourceAmount: '12.5' })
  assert.match(note, /Pagas 5000 SQGROW/)
  assert.doesNotMatch(note, /12\.5/)
})

test('sin nota para Bitcoin ni para Simple Bridge', () => {
  assert.equal(payFirstNote(quote, { ...meta, sourceChain: { kind: 'btc', name: 'Bitcoin' } }), null)
  assert.equal(payFirstNote({ ...quote, privacy: false, inputFormatted: '1', outputFormatted: '1' }, meta), null)
})
