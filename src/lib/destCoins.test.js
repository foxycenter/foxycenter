import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { priceHints } from './swap.js'
import { parseUsdc } from '@silentswap/sdk'
import { getAssetOnChain } from '@silentswap/assets'
import { DESTINATIONS, DEST_CURRENCY_ITEMS, EXTRA_EVM_DEST_SPECS, buildEvmDestination, findDestination } from './chains.js'
import { buildQuoteRequest, liveQuotePlan, requestQuote } from './swap.js'
import { summarizeQuote } from './quoteSummary.js'

beforeEach(() => priceHints.clear())

const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const evmSrc = { id: 56, kind: 'evm' }
const usdcTok = { symbol: 'USDC', decimals: 18 }
const ZERO = '0x0000000000000000000000000000000000000000'

test('destinos originales intactos: USDC Base, USDC BNB y BTC siguen primero y sin dest explícito', () => {
  assert.deepEqual(DESTINATIONS.slice(0, 3).map((d) => d.key), ['usdc-8453', 'usdc-56', 'btc'])
  assert.equal(DESTINATIONS[0].dest, undefined)
  assert.equal(DESTINATIONS[0].pricing, undefined)
  assert.equal(DESTINATIONS[0].privateOnly, undefined)
  assert.equal(findDestination('no-existe').key, 'usdc-8453')
})

test('lista curada: ETH, USDT, POL, BNB y USDC extra con direcciones del registro', () => {
  const keys = DESTINATIONS.map((d) => d.key)
  assert.equal(new Set(keys).size, keys.length, 'claves repetidas')
  for (const k of ['eth-1', 'eth-8453', 'eth-42161', 'eth-10', 'usdt-1', 'usdt-42161', 'usdt-10', 'usdt-137', 'usdt-56', 'pol-137', 'bnb-56', 'usdc-1', 'usdc-42161']) {
    assert.ok(keys.includes(k), `falta ${k}`)
  }
  for (const spec of EXTRA_EVM_DEST_SPECS) {
    for (const id of spec.chains) {
      const d = findDestination(`${spec.symbol.toLowerCase()}-${id}`)
      const reg = getAssetOnChain(spec.symbol, id)
      assert.equal(d.dest.assetId, reg.address)
      assert.equal(d.dest.assetDecimals, reg.decimals)
      assert.equal(d.decimals, reg.decimals)
      assert.equal(d.dest.chainId, d.chainId)
      assert.equal(d.dest.kind, 'evm')
      assert.equal(d.dest.assetSymbol, spec.symbol)
      assert.equal(d.privateOnly, true)
    }
  }
})

test('token nativo usa el centinela 0x000…0; USDT en BNB tiene 18 decimales y en Ethereum 6', () => {
  const eth = findDestination('eth-8453')
  assert.equal(eth.isNative, true)
  assert.equal(eth.dest.assetId, ZERO)
  assert.equal(eth.dest.assetDecimals, 18)
  assert.equal(findDestination('pol-137').dest.assetId, ZERO)
  assert.equal(findDestination('usdt-56').dest.assetDecimals, 18)
  assert.equal(findDestination('usdt-1').dest.assetDecimals, 6)
  assert.equal(findDestination('usdt-1').isNative, false)
  assert.equal(findDestination('usdt-1').dest.assetId, '0xdAC17F958D2ee523a2206206994597C13D831ec7')
})

test('buildEvmDestination no inventa: sin registro devuelve null', () => {
  const none = { getAsset: () => null, getAssetOnChain: () => null }
  assert.equal(buildEvmDestination({ symbol: 'ETH', pricing: 'floating' }, 1, { assets: none }), null)
  assert.equal(buildEvmDestination({ symbol: 'ETH', pricing: 'floating' }, 999999), null)
})

test('selector de destinos: cada fila tiene icono local, red y dirección', () => {
  assert.equal(DEST_CURRENCY_ITEMS.length, DESTINATIONS.length)
  for (const it of DEST_CURRENCY_ITEMS) {
    assert.ok(it.tokenIcon && it.tokenIcon.startsWith('./icons/'), `${it.key} sin icono`)
    assert.ok(it.networkName)
  }
  const eth = DEST_CURRENCY_ITEMS.find((i) => i.key === 'eth-10')
  assert.equal(eth.tokenIcon, './icons/tokens/eth.png')
  assert.equal(eth.chainIcon, './icons/chains/10.png')
  assert.equal(eth.address, ZERO)
})

test('solicitud de cotización: ETH en Base lleva dest con la misma cadena y centinela nativo', () => {
  const d = findDestination('eth-8453')
  const req = buildQuoteRequest({ privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, receiveUsdc: '1', destination: d, recipient: ME, inputAddress: ME, outputAmount: parseUsdc('50') })
  const out = req.outputs[0]
  assert.equal(out.chainId, 8453)
  assert.deepEqual(out.dest, { kind: 'evm', chainId: 8453, assetId: ZERO, assetSymbol: 'ETH', assetDecimals: 18, slippageBps: 100 })
  assert.equal(out.address, ME)
  assert.equal(req.outputs.length, 1)
  // no se comparte el objeto del catálogo
  out.dest.assetId = 'x'
  assert.equal(d.dest.assetId, ZERO)
})

test('USDC Base original sigue sin dest explícito en privado', () => {
  const d = findDestination('usdc-8453')
  const req = buildQuoteRequest({ privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, receiveUsdc: '20', destination: d, recipient: ME, inputAddress: ME, outputAmount: parseUsdc('20') })
  assert.deepEqual(req.outputs[0], { address: ME, chainId: 8453, amount: parseUsdc('20') })
})

test('sin PRIVATE, los destinos nuevos se rechazan antes de llamar a la API', () => {
  const d = findDestination('usdt-42161')
  assert.throws(() => buildQuoteRequest({ privacy: false, sourceChain: evmSrc, sourceToken: usdcTok, sourceAmount: '10', destination: d, recipient: ME }), /PRIVATE/)
  assert.deepEqual(liveQuotePlan({ amount: '20', privacy: false, sourceKind: 'evm', destinationKind: 'evm', destinationPrivateOnly: true, connectedAddress: ME }), { skip: 'unsupported' })
  // USDC original sin privacidad sigue permitido
  const ok = liveQuotePlan({ amount: '20', privacy: false, sourceKind: 'evm', destinationKind: 'evm', connectedAddress: ME })
  assert.equal(ok.recipient, ME)
})

test('destino EVM nuevo: el destinatario por defecto es la billetera conectada', () => {
  const plan = liveQuotePlan({ amount: '0.01', privacy: true, sourceKind: 'evm', destinationKind: 'evm', destinationPrivateOnly: true, connectedAddress: ME, recipient: '' })
  assert.deepEqual(plan, { inputAddress: ME, recipient: ME })
})

function floatingClient(priceUsdcPerEth, seen) {
  return {
    async quote(req) {
      const budget = req.outputs[0].amount // USDC 18 dec
      seen.push(req)
      const wei = (budget * 995n / 1000n * 10n ** 18n) / (BigInt(priceUsdcPerEth) * 10n ** 18n) // 0,5 % de costo
      return { privacy: true, amount: budget, payoutAmount: budget.toString(), dest: { expectedDestAmount: wei.toString(), minDestAmount: ((wei * 97n) / 100n).toString(), assetDecimals: 18, assetSymbol: 'ETH' } }
    },
  }
}

test('ETH destino: 0.01 ETH se cotiza por su equivalente en USDC (sonda de 50 y ajuste)', async () => {
  const seen = []
  const d = findDestination('eth-1')
  const q = await requestQuote({ client: floatingClient(3000, seen), privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '0.01', destination: d, recipient: ME, inputAddress: ME })
  assert.equal(seen[0].outputs[0].amount, parseUsdc('50'))
  const final = seen[seen.length - 1].outputs[0].amount
  assert.ok(final >= parseUsdc('30') && final < parseUsdc('31'), `final=${final}`)
  const got = BigInt(q.dest.expectedDestAmount)
  assert.ok(got >= 10n ** 16n && got <= 101n * 10n ** 14n, `wei=${got}`)
  for (const r of seen) assert.equal(r.outputs[0].dest.assetId, ZERO)
})

test('USDT destino (6 y 18 decimales): parte del monto escrito y cubre lo pedido sin pasarse', async () => {
  for (const key of ['usdt-42161', 'usdt-56']) {
    const d = findDestination(key)
    const seen = []
    const client = {
      async quote(req) {
        const budget = req.outputs[0].amount
        seen.push(budget)
        const out = (budget * 990n) / 1000n // 1 % de costo
        const got = out / 10n ** BigInt(18 - d.decimals)
        return { privacy: true, amount: budget, payoutAmount: budget.toString(), dest: { expectedDestAmount: got.toString(), assetDecimals: d.decimals, assetSymbol: 'USDT' } }
      },
    }
    const q = await requestQuote({ client, privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '20', destination: d, recipient: ME, inputAddress: ME })
    assert.equal(seen[0], parseUsdc('20'), 'sin sonda de precio')
    const target = 20n * 10n ** BigInt(d.decimals)
    const got = BigInt(q.dest.expectedDestAmount)
    assert.ok(got >= target && got <= target + target / 100n, `${key} got=${got}`)
  }
})

test('ETH bajo el mínimo: el error trae el mínimo en ETH', async () => {
  const { AmountOutOfRangeError } = await import('@silentswap/sdk')
  let n = 0
  const client = {
    async quote(req) {
      n += 1
      if (n === 1) return { privacy: true, amount: req.outputs[0].amount, payoutAmount: req.outputs[0].amount.toString(), dest: { expectedDestAmount: (10n ** 16n).toString(), assetDecimals: 18, assetSymbol: 'ETH' } }
      throw new AmountOutOfRangeError('amount_below_minimum', { payoutAmount: '1', minPayoutAmount: parseUsdc('10').toString(), usdcDecimals: 18 })
    },
  }
  await assert.rejects(
    requestQuote({ client, privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '0.0001', destination: findDestination('eth-8453'), recipient: ME, inputAddress: ME }),
    (e) => e.minDest?.symbol === 'ETH' && e.minDest.raw === 2n * 10n ** 15n,
  )
})

test('resumen: muestra esperado y mínimo que recibe en ETH', () => {
  const quote = {
    privacy: true, amount: parseUsdc('31').toString(), payoutAmount: parseUsdc('30').toString(), serviceFee: '0', integratorFee: '0',
    dest: { expectedDestAmount: '10100000000000000', minDestAmount: '9797000000000000', assetDecimals: 18, assetSymbol: 'ETH' },
  }
  const s = summarizeQuote(quote, { sourceChain: evmSrc, sourceToken: usdcTok, destination: findDestination('eth-8453'), sourceAmount: '0.01' })
  assert.equal(s.receiveText, '0.0101 ETH')
  assert.equal(s.minText, '0.009797 ETH')
})

test('429 en el ajuste de ETH: no se devuelve la sonda de 50 USDC (muy lejos de lo escrito)', async () => {
  let n = 0
  const client = {
    async quote(req) {
      n += 1
      if (n === 1) return { privacy: true, amount: req.outputs[0].amount, payoutAmount: req.outputs[0].amount.toString(), dest: { expectedDestAmount: (37n * 10n ** 15n).toString(), assetDecimals: 18, assetSymbol: 'ETH' } }
      const e = new Error('rate limited'); e.status = 429; throw e
    },
  }
  await assert.rejects(
    requestQuote({ client, privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '0.004', destination: findDestination('eth-8453'), recipient: ME, inputAddress: ME, sleepFn: async () => {} }),
    (e) => e.status === 429,
  )
})

test('429 pasajero en el ajuste: se reintenta y se obtiene la cotización ajustada', async () => {
  let n = 0
  const client = {
    async quote(req) {
      n += 1
      const budget = req.outputs[0].amount
      if (n === 2) { const e = new Error('rate limited'); e.status = 429; throw e }
      const wei = (budget * 10n ** 18n) / (3000n * 10n ** 18n)
      return { privacy: true, amount: budget, payoutAmount: budget.toString(), dest: { expectedDestAmount: wei.toString(), assetDecimals: 18, assetSymbol: 'ETH' } }
    },
  }
  const q = await requestQuote({ client, privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '0.01', destination: findDestination('eth-8453'), recipient: ME, inputAddress: ME, sleepFn: async () => {} })
  assert.ok(BigInt(q.dest.expectedDestAmount) >= 10n ** 16n && BigInt(q.dest.expectedDestAmount) <= 102n * 10n ** 14n)
})

test('ApeChain y Blast no aparecen como origen (igual que Degen)', async () => {
  const { SOURCE_CHAINS, SOURCE_CURRENCY_ITEMS, NETWORK_CHIPS, findSourceChain } = await import('./chains.js')
  for (const id of [33139, 81457, 666666666]) {
    assert.equal(findSourceChain(id), null)
    assert.equal(SOURCE_CHAINS.some((c) => Number(c.id) === id), false)
    assert.equal(SOURCE_CURRENCY_ITEMS.some((i) => Number(i.chainId) === id), false)
    assert.equal(NETWORK_CHIPS.some((c) => Number(c.id) === id), false)
  }
  // BNB y Ethereum siguen visibles como origen.
  assert.ok(findSourceChain(56))
  assert.ok(findSourceChain(1))
})

test('Bitcoin no aparece como origen; sí como destino', async () => {
  const { SOURCE_CHAINS, SOURCE_CURRENCY_ITEMS, NETWORK_CHIPS, DEST_CURRENCY_ITEMS, DEST_NETWORK_CHIPS, findSourceChain, findDestination, BTC_PICKER_CHAIN_ID } = await import('./chains.js')
  assert.equal(SOURCE_CHAINS.some((c) => c.kind === 'btc'), false)
  assert.equal(SOURCE_CURRENCY_ITEMS.some((i) => i.symbol === 'BTC' || i.chainKind === 'btc'), false)
  assert.equal(NETWORK_CHIPS.some((c) => c.label === 'Bitcoin' || c.id === BTC_PICKER_CHAIN_ID), false)
  assert.equal(findSourceChain(BTC_PICKER_CHAIN_ID), null)
  assert.equal(findDestination('btc').kind, 'btc')
  assert.ok(DEST_CURRENCY_ITEMS.some((i) => i.key === 'btc'))
  assert.ok(DEST_NETWORK_CHIPS.some((c) => c.label === 'Bitcoin'))
})

test('SQGROW en Ethereum: origen y destino con el contrato oficial y 9 decimales', async () => {
  const { SQGROW_ETH, sourceTokensForChain, SOURCE_CURRENCY_ITEMS, DEST_CURRENCY_ITEMS, findDestination, findSourceChain } = await import('./chains.js')
  const ADDR = '0xb72E76cCf005313868DB7b48070901a44629da98'
  assert.equal(SQGROW_ETH.address, ADDR)
  assert.equal(SQGROW_ETH.decimals, 9)
  assert.equal(SQGROW_ETH.viaSourceToken, true)
  const eth = findSourceChain(1)
  const tokens = sourceTokensForChain(eth)
  const src = tokens.find((t) => t.symbol === 'SQGROW')
  assert.ok(src)
  assert.equal(src.address, ADDR)
  assert.equal(src.decimals, 9)
  assert.equal(src.viaSourceToken, true)
  assert.ok(SOURCE_CURRENCY_ITEMS.some((i) => i.key === '1:SQGROW' && i.address === ADDR))
  // No se ofrece en BNB ni en Base (no hay contrato oficial ahí).
  assert.equal(sourceTokensForChain(findSourceChain(56)).some((t) => t.symbol === 'SQGROW'), false)
  assert.equal(SOURCE_CURRENCY_ITEMS.some((i) => i.symbol === 'SQGROW' && i.chainId !== 1), false)
  const d = findDestination('sqgrow-1')
  assert.equal(d.chainId, 1)
  assert.equal(d.decimals, 9)
  assert.equal(d.assetAddress, ADDR)
  assert.equal(d.dest.assetId, ADDR)
  assert.equal(d.dest.assetDecimals, 9)
  assert.equal(d.dest.assetSymbol, 'SQGROW')
  assert.equal(d.dest.chainId, 1)
  assert.equal(d.pricing, 'floating')
  assert.equal(d.privateOnly, true)
  const row = DEST_CURRENCY_ITEMS.find((i) => i.key === 'sqgrow-1')
  assert.equal(row.tokenIcon, './icons/tokens/sqgrow.png')
  assert.equal(row.address, ADDR)
})

test('solicitud de cotización: SQGROW origen usa sourceToken; destino lleva dest en Ethereum', () => {
  const d = findDestination('sqgrow-1')
  const reqDest = buildQuoteRequest({ privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, receiveUsdc: '1', destination: d, recipient: ME, inputAddress: ME, outputAmount: parseUsdc('50') })
  assert.equal(reqDest.outputs[0].chainId, 1)
  assert.deepEqual(reqDest.outputs[0].dest, { kind: 'evm', chainId: 1, assetId: '0xb72E76cCf005313868DB7b48070901a44629da98', assetSymbol: 'SQGROW', assetDecimals: 9, slippageBps: 100 })
  const sq = { symbol: 'SQGROW', decimals: 9, address: '0xb72E76cCf005313868DB7b48070901a44629da98', viaSourceToken: true }
  const usdcDest = findDestination('usdc-8453')
  const reqSrc = buildQuoteRequest({ privacy: true, sourceChain: { id: 1, kind: 'evm' }, sourceToken: sq, receiveUsdc: '20', destination: usdcDest, recipient: ME, inputAddress: ME, outputAmount: parseUsdc('20') })
  assert.deepEqual(reqSrc.sourceToken, { address: sq.address, decimals: 9, symbol: 'SQGROW' })
  assert.equal(reqSrc.sourceAsset, undefined)
})
