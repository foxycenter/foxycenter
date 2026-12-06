import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatBalanceAmount } from './format.js'
import { readSourceBalance } from './balanceCheck.js'
import {
  canShowSourceBalance,
  formatSourceBalanceLabel,
  readDevPreviewSaldo,
  PREVIEW_SALDO_AMOUNT,
  PREVIEW_SALDO_DECIMALS,
} from './sourceBalance.js'

const SQGROW = { symbol: 'SQGROW', decimals: 9, address: '0xb72E76cCf005313868DB7b48070901a44629da98', isNative: false }
const ETH = { symbol: 'ETH', decimals: 18, address: null, isNative: true }

test('formatBalanceAmount: miles con coma y hasta 6 decimales (como SilentSwap)', () => {
  assert.equal(formatBalanceAmount(PREVIEW_SALDO_AMOUNT, PREVIEW_SALDO_DECIMALS), '277,848.4622')
  assert.equal(formatBalanceAmount(1_250_000n * 10n ** 9n, 9), '1,250,000')
  assert.equal(formatBalanceAmount(1234000000n, 9), '1.234')
  assert.equal(formatBalanceAmount(1n, 18), '0')
  assert.equal(formatBalanceAmount(0n, 9), '0')
})

test('formatSourceBalanceLabel arma "cantidad símbolo"', () => {
  assert.equal(formatSourceBalanceLabel(PREVIEW_SALDO_AMOUNT, 9, 'SQGROW'), '277,848.4622 SQGROW')
  assert.equal(formatSourceBalanceLabel(null, 9, 'SQGROW'), '')
})

test('canShowSourceBalance: solo wallet conectada y origen EVM con token', () => {
  assert.equal(canShowSourceBalance({ connected: true, isBtcSource: false, token: SQGROW }), true)
  assert.equal(canShowSourceBalance({ connected: true, isBtcSource: false, token: ETH }), true)
  assert.equal(canShowSourceBalance({ connected: false, isBtcSource: false, token: SQGROW }), false)
  assert.equal(canShowSourceBalance({ connected: true, isBtcSource: true, token: { symbol: 'BTC', isNative: true } }), false)
  assert.equal(canShowSourceBalance({ connected: true, isBtcSource: false, token: { symbol: 'X', isNative: false, address: null } }), false)
})

test('readDevPreviewSaldo solo funciona con el flag enabled y ?previewSaldo=1', () => {
  assert.equal(readDevPreviewSaldo('?previewSaldo=1', { enabled: false }), null)
  assert.equal(readDevPreviewSaldo('?previewSaldo=1'), null)
  assert.equal(readDevPreviewSaldo('', { enabled: true }), null)
  const p = readDevPreviewSaldo('?previewSaldo=1&dest=eth-1', { enabled: true })
  assert.equal(p.value, PREVIEW_SALDO_AMOUNT)
  assert.equal(p.destKey, 'eth-1')
  assert.equal(readDevPreviewSaldo('?previewSaldo=1&dest=<x>', { enabled: true }).destKey, null)
})

test('readSourceBalance: ERC-20, nativo, y null si falla', async () => {
  const account = '0xF104000000000000000000000000000000001F81'
  const erc20 = { async readContract({ functionName, args }) { assert.equal(functionName, 'balanceOf'); assert.deepEqual(args, [account]); return PREVIEW_SALDO_AMOUNT } }
  assert.equal(await readSourceBalance({ account, publicClient: erc20, token: SQGROW }), PREVIEW_SALDO_AMOUNT)
  const native = { async getBalance({ address }) { assert.equal(address, account); return 2n * 10n ** 18n } }
  assert.equal(await readSourceBalance({ account, publicClient: native, token: ETH }), 2n * 10n ** 18n)
  const boom = { async readContract() { throw new Error('rpc') } }
  assert.equal(await readSourceBalance({ account, publicClient: boom, token: SQGROW }), null)
  assert.equal(await readSourceBalance({ account: null, publicClient: erc20, token: SQGROW }), null)
})
