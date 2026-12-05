// Catálogo de cadenas y tokens para los selectores.
// Las cadenas EVM se leen en tiempo de ejecución desde @silentswap/chains
// (listSourceChains). Bitcoin se ofrece como destino; como origen se oculta (ver abajo).
import {
  chainIconUrl,
  getSimpleBridgeChainId,
  getUtxoChain,
  listChains,
  listSourceChains,
  listUtxoChains,
} from '@silentswap/chains'
import {
  NATIVE_TOKEN_SENTINEL,
  getAsset,
  getAssetOnChain,
  getUtxoAsset,
  listAssetsForChain,
} from '@silentswap/assets'

const btcUtxo = getUtxoChain('btc') ?? listUtxoChains().find((c) => c.name === 'btc')
const btcAsset = getUtxoAsset('BTC')

export const BTC_PICKER_CHAIN_ID = btcUtxo?.pickerChainId ?? -1
// Identificador Relay de destino Bitcoin: getSimpleBridgeChainId(-1) en el SDK.
export const BTC_DEST_CHAIN_ID = getSimpleBridgeChainId(BTC_PICKER_CHAIN_ID)

// Orígenes que el registro del SDK lista, pero SilentSwap rechaza al cotizar:
// se ocultan del selector para que nadie elija una red que no va a funcionar.
// - Degen (666666666): unsupported_source_chain
// - ApeChain (33139): el puente responde CHAIN_DISABLED
// - Blast (81457): el puente responde UNSUPPORTED_CHAIN («Origin chain 81457 not supported»)
const HIDDEN_SOURCE_CHAIN_IDS = new Set([666666666, 33139, 81457])

const evmSources = listSourceChains().filter(
  (c) => c.kind === 'evm' && !HIDDEN_SOURCE_CHAIN_IDS.has(Number(c.chainId)),
)

export const EVM_SOURCE_CHAINS = evmSources.map((c) => ({
  id: c.chainId,
  kind: 'evm',
  name: c.displayName,
  icon: chainIconUrl(c.chainId),
  viemChain: c.viemChain,
  nativeSymbol: c.viemChain.nativeCurrency?.symbol ?? 'ETH',
  nativeDecimals: c.viemChain.nativeCurrency?.decimals ?? 18,
}))

export const BTC_CHAIN = {
  id: BTC_PICKER_CHAIN_ID,
  kind: 'btc',
  name: btcUtxo?.displayName ?? 'Bitcoin',
  icon: chainIconUrl(BTC_PICKER_CHAIN_ID),
  nativeSymbol: btcAsset?.symbol ?? btcUtxo?.symbol ?? 'BTC',
  nativeDecimals: btcAsset?.decimals ?? btcUtxo?.decimals ?? 8,
}

// Orígenes: redes EVM de SilentSwap, menos las ocultas. Bitcoin no se ofrece
// como origen: en las pruebas, 0.0003 BTC (~10 USDC) quedó bajo el mínimo de
// 12 USDC, y por encima de ese mínimo la API exige UTXOs reales (dirección
// vacía: INSUFFICIENT_FUNDS; direcciones públicas conocidas: bloqueadas).
// Sigue disponible como destino (BTC_CHAIN).
export const SOURCE_CHAINS = [...EVM_SOURCE_CHAINS]

export function findSourceChain(id) {
  return SOURCE_CHAINS.find((c) => c.id === Number(id)) ?? null
}

export function getEvmViemChains() {
  return EVM_SOURCE_CHAINS.map((c) => c.viemChain)
}

// Tokens de origen que no están en @silentswap/assets. Contrato y decimales
// verificados en CoinGecko, CoinMarketCap, Etherscan y en cadena (eth_call).
// SQGROW (SquidGrow) vive solo en Ethereum tras la migración de 2024 (BSC se
// discontinuó). Dirección 0xb72E76cCf005313868DB7b48070901a44629da98, 9 decimales.
// Impuesto actual de transferencia: 0 % (GoPlus, 5 dic 2026); el contrato conserva
// un administrador que podría cambiar comisiones. Cotizaciones reales OK como
// origen y destino. Se envía como sourceToken (address + decimals + symbol).
export const SQGROW_ETH = {
  symbol: 'SQGROW',
  name: 'SquidGrow',
  decimals: 9,
  address: '0xb72E76cCf005313868DB7b48070901a44629da98',
  isNative: false,
  viaSourceToken: true,
}

export const EXTRA_SOURCE_TOKENS = [{ chainId: 1, token: SQGROW_ETH }]

// Tokens de origen para una cadena EVM (registro curado + token nativo si falta).
export function sourceTokensForChain(chain) {
  if (!chain) return []
  if (chain.kind === 'btc') {
    return [{
      symbol: btcAsset?.symbol ?? 'BTC',
      name: btcAsset?.name ?? 'Bitcoin',
      decimals: btcAsset?.decimals ?? 8,
      isNative: true,
      address: null,
    }]
  }
  const curated = listAssetsForChain(chain.id).map((a) => {
    const dep = getAssetOnChain(a.symbol, chain.id)
    return {
      symbol: a.symbol,
      name: a.name ?? a.symbol,
      decimals: dep?.decimals ?? 18,
      address: dep?.address ?? null,
      isNative: Boolean(a.isNative) || dep?.address === NATIVE_TOKEN_SENTINEL,
    }
  })
  const hasNative = curated.some(
    (t) => t.isNative || t.symbol.toUpperCase() === chain.nativeSymbol.toUpperCase(),
  )
  if (!hasNative) {
    curated.unshift({
      symbol: chain.nativeSymbol,
      name: chain.viemChain?.nativeCurrency?.name ?? chain.nativeSymbol,
      decimals: chain.nativeDecimals,
      address: NATIVE_TOKEN_SENTINEL,
      isNative: true,
      viaSourceToken: true,
    })
  }
  for (const extra of EXTRA_SOURCE_TOKENS) {
    if (Number(extra.chainId) !== Number(chain.id)) continue
    if (curated.some((t) => t.symbol.toUpperCase() === extra.token.symbol.toUpperCase())) continue
    curated.push({ ...extra.token })
  }
  return curated
}

// Destinos oficiales del SDK 2.3.0 (listChains / RECIPIENT_CHAINS):
// USDC en las cadenas de destinatario (hoy Base y BNB Chain) + Bitcoin.
// Direcciones, decimales y nombres salen del registro, no se copian a mano.
const usdcAsset = getAsset('USDC')

// listChains() en JS enumera las claves numéricas en orden ascendente
// (BNB 56 antes que Base 8453). El registro del SDK documenta Base
// como destino por defecto de V1: lo ponemos primero.
function officialRecipientChains() {
  const chains = listChains()
  const preferred = [8453, 56]
  const head = preferred.map((id) => chains.find((c) => c.chainId === id)).filter(Boolean)
  const rest = chains.filter((c) => !preferred.includes(c.chainId))
  return [...head, ...rest]
}

// Destinos EVM adicionales (SilentSwap «arbitrary dest»): el destinatario recibe
// un activo distinto de USDC en la cadena que elijas. Lista curada, probada con
// cotizaciones reales de SilentSwap (sin mover dinero). Las direcciones y los
// decimales salen SIEMPRE del registro @silentswap/assets, nunca a mano; si el
// registro no trae el activo en esa cadena, esa fila no se crea.
// - pricing 'stable': activo ≈ 1 USD (el presupuesto inicial es el monto escrito).
// - pricing 'floating': el precio se mueve (se averigua con una primera cotización).
// - suspiciousAbove: monto a partir del cual se avisa «va en la moneda, no en dólares».
// Estos destinos solo existen con PRIVATE activado (Simple Bridge no los cotiza).
export const EXTRA_EVM_DEST_SPECS = [
  { symbol: 'ETH', pricing: 'floating', suspiciousAbove: 5, chains: [1, 8453, 42161, 10] },
  { symbol: 'USDT', pricing: 'stable', chains: [1, 42161, 10, 137, 56] },
  { symbol: 'POL', pricing: 'floating', suspiciousAbove: 10000, chains: [137] },
  { symbol: 'BNB', pricing: 'floating', suspiciousAbove: 20, chains: [56] },
  { symbol: 'USDC', pricing: 'stable', chains: [1, 42161] },
]

// Slippage del tramo de destino (100 = 1 %), el valor por defecto de la API.
export const DEST_SLIPPAGE_BPS = 100

export function buildEvmDestination(spec, chainId, { assets = { getAsset, getAssetOnChain }, chains = EVM_SOURCE_CHAINS } = {}) {
  const chain = chains.find((c) => Number(c.id) === Number(chainId))
  const meta = assets.getAsset(spec.symbol)
  const dep = assets.getAssetOnChain(spec.symbol, chainId)
  if (!chain || !meta || !dep?.address || !Number.isInteger(dep.decimals)) return null
  const isNative = Boolean(meta.isNative) || dep.address === NATIVE_TOKEN_SENTINEL
  return {
    key: `${spec.symbol.toLowerCase()}-${chainId}`,
    kind: 'evm',
    chainId: Number(chainId),
    chainName: chain.name,
    symbol: meta.symbol,
    name: meta.name ?? meta.symbol,
    decimals: dep.decimals,
    assetAddress: dep.address,
    isNative,
    pricing: spec.pricing,
    privateOnly: true,
    suspiciousAbove: spec.suspiciousAbove ?? null,
    icon: chainIconUrl(chainId),
    dest: {
      kind: 'evm',
      chainId: Number(chainId),
      assetId: dep.address,
      assetSymbol: meta.symbol,
      assetDecimals: dep.decimals,
      slippageBps: DEST_SLIPPAGE_BPS,
    },
  }
}

function extraEvmDestinations() {
  return EXTRA_EVM_DEST_SPECS.flatMap((spec) =>
    spec.chains.map((id) => buildEvmDestination(spec, id)).filter(Boolean),
  )
}

// SQGROW no está en el registro: se arma a mano solo con datos verificados (arriba).
function verifiedSqgrowDestination() {
  const chain = EVM_SOURCE_CHAINS.find((c) => Number(c.id) === 1)
  if (!chain) return []
  const { address, symbol, name, decimals } = SQGROW_ETH
  return [{
    key: 'sqgrow-1',
    kind: 'evm',
    chainId: 1,
    chainName: chain.name,
    symbol,
    name,
    decimals,
    assetAddress: address,
    isNative: false,
    pricing: 'floating',
    privateOnly: true,
    suspiciousAbove: 50000,
    icon: chainIconUrl(1),
    dest: {
      kind: 'evm',
      chainId: 1,
      assetId: address,
      assetSymbol: symbol,
      assetDecimals: decimals,
      slippageBps: DEST_SLIPPAGE_BPS,
    },
  }]
}

export const DESTINATIONS = [
  ...officialRecipientChains().map((c) => {
    const usdc = getAssetOnChain('USDC', c.chainId)
    return {
      key: `usdc-${c.chainId}`,
      kind: 'evm',
      chainId: c.chainId,
      chainName: c.displayName,
      symbol: usdcAsset?.symbol ?? 'USDC',
      name: usdcAsset?.name ?? 'USD Coin',
      decimals: usdc?.decimals ?? 6,
      usdcAddress: usdc?.address ?? c.usdcAddress,
      icon: chainIconUrl(c.chainId),
    }
  }),
  {
    key: 'btc',
    kind: 'btc',
    chainId: BTC_DEST_CHAIN_ID,
    chainName: btcUtxo?.displayName ?? 'Bitcoin',
    symbol: btcAsset?.symbol ?? 'BTC',
    name: btcAsset?.name ?? 'Bitcoin',
    decimals: btcAsset?.decimals ?? 8,
    icon: chainIconUrl(BTC_PICKER_CHAIN_ID),
    btcDest: {
      kind: 'utxo',
      chainId: BTC_DEST_CHAIN_ID,
      assetId: 'btc',
      assetSymbol: btcAsset?.symbol ?? 'BTC',
      assetDecimals: btcAsset?.decimals ?? 8,
    },
  },
  ...extraEvmDestinations(),
  ...verifiedSqgrowDestination(),
]

export function findDestination(key) {
  return DESTINATIONS.find((d) => d.key === key) ?? DESTINATIONS[0]
}

// ---- Catálogo plano para el selector "Seleccionar moneda" ----
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const TOKEN_ICON_FILES = new Set(['usdc', 'usdt', 'dai', 'weth', 'wbtc', 'eth', 'bnb', 'pol', 'btc', 'sqgrow'])

export function localChainIcon(chain) {
  if (!chain) return null
  if (chain.kind === 'btc') return './icons/chains/btc.png'
  return `./icons/chains/${chain.id}.png`
}

export function localTokenIcon(symbol, chain) {
  const s = String(symbol ?? '').toLowerCase()
  if (TOKEN_ICON_FILES.has(s)) return `./icons/tokens/${s}.png`
  // Tokens nativos sin logo propio usan el logo de su red.
  return localChainIcon(chain)
}

function shortNetworkName(chain) {
  if (chain.kind === 'btc') return 'Bitcoin'
  if (chain.id === 56) return 'BNB'
  return chain.name
}

export const NETWORK_CHIPS = SOURCE_CHAINS.map((c) => ({
  id: c.id,
  label: shortNetworkName(c),
  icon: localChainIcon(c),
}))

// Todas las combinaciones token + red de origen (EVM + Bitcoin).
export const SOURCE_CURRENCY_ITEMS = SOURCE_CHAINS.flatMap((chain) =>
  sourceTokensForChain(chain).map((token) => ({
    key: `${chain.id}:${token.symbol}`,
    chainId: chain.id,
    chainKind: chain.kind,
    networkName: chain.name,
    symbol: token.symbol,
    name: token.name,
    address: token.address ?? ZERO_ADDRESS,
    isNative: Boolean(token.isNative),
    tokenIcon: localTokenIcon(token.symbol, chain),
    chainIcon: localChainIcon(chain),
    token,
  })),
)

// Destinos disponibles en v1 con el mismo formato de fila.
export const DEST_CURRENCY_ITEMS = DESTINATIONS.map((d) => {
  const chain = d.kind === 'btc' ? BTC_CHAIN : EVM_SOURCE_CHAINS.find((c) => c.id === d.chainId)
  const address = d.kind === 'btc' ? ZERO_ADDRESS : (d.assetAddress ?? d.usdcAddress)
  return {
    key: d.key,
    chainId: d.kind === 'btc' ? BTC_PICKER_CHAIN_ID : d.chainId,
    chainKind: d.kind,
    networkName: d.chainName,
    symbol: d.symbol,
    name: d.name,
    address,
    isNative: d.kind === 'btc' || Boolean(d.isNative),
    tokenIcon: localTokenIcon(d.symbol, chain),
    chainIcon: localChainIcon(chain),
    destination: d,
  }
})

// Redes del selector de destino (incluye Bitcoin, aunque no se pague con BTC).
export const DEST_NETWORK_CHIPS = (() => {
  const seen = new Set()
  const chips = []
  for (const it of DEST_CURRENCY_ITEMS) {
    if (seen.has(it.chainId)) continue
    seen.add(it.chainId)
    const chain = it.chainKind === 'btc' ? BTC_CHAIN : EVM_SOURCE_CHAINS.find((c) => c.id === it.chainId)
    chips.push({
      id: it.chainId,
      label: it.chainKind === 'btc' ? 'Bitcoin' : shortNetworkName(chain ?? { id: it.chainId, name: it.networkName }),
      icon: it.chainIcon,
    })
  }
  return chips
})()
