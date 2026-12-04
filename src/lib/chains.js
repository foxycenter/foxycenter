// Catálogo de cadenas y tokens para los selectores.
// Las cadenas EVM se leen en tiempo de ejecución desde @silentswap/chains
// (listSourceChains). Bitcoin se agrega como origen y destino.
import {
  chainIconUrl,
  listSourceChains,
  listUtxoChains,
} from '@silentswap/chains'
import {
  NATIVE_TOKEN_SENTINEL,
  getAssetOnChain,
  listAssetsForChain,
} from '@silentswap/assets'

export const BTC_PICKER_CHAIN_ID = -1
// Identificador que usa la ruta de destino de Bitcoin (Relay).
export const BTC_DEST_CHAIN_ID = 8253038

// Cadenas que la API rechaza con unsupported_source_chain: se ocultan del selector.
const HIDDEN_SOURCE_CHAIN_IDS = new Set([666666666]) // Degen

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

const btcUtxo = listUtxoChains().find((c) => c.name === 'btc')

export const BTC_CHAIN = {
  id: BTC_PICKER_CHAIN_ID,
  kind: 'btc',
  name: btcUtxo?.displayName ?? 'Bitcoin',
  icon: chainIconUrl(BTC_PICKER_CHAIN_ID),
  nativeSymbol: 'BTC',
  nativeDecimals: 8,
}

// Orígenes disponibles en v1: todas las EVM de SilentSwap + Bitcoin.
export const SOURCE_CHAINS = [...EVM_SOURCE_CHAINS, BTC_CHAIN]

export function findSourceChain(id) {
  return SOURCE_CHAINS.find((c) => c.id === Number(id)) ?? null
}

export function getEvmViemChains() {
  return EVM_SOURCE_CHAINS.map((c) => c.viemChain)
}

// Tokens de origen para una cadena EVM (registro curado + token nativo si falta).
export function sourceTokensForChain(chain) {
  if (!chain) return []
  if (chain.kind === 'btc') {
    return [{ symbol: 'BTC', name: 'Bitcoin', decimals: 8, isNative: true, address: null }]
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
  return curated
}

// Destinos en v1:
// - USDC directo en Base y BNB Chain (rutas directas del registro de destinatarios)
// - BTC (ruta de destino UTXO, solo con privacidad activada)
export const DESTINATIONS = [
  {
    key: 'usdc-8453',
    kind: 'evm',
    chainId: 8453,
    chainName: 'Base',
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    usdcAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    icon: chainIconUrl(8453),
  },
  {
    key: 'usdc-56',
    kind: 'evm',
    chainId: 56,
    chainName: 'BNB Chain',
    symbol: 'USDC',
    name: 'USD Coin (Binance-Peg)',
    decimals: 18,
    usdcAddress: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
    icon: chainIconUrl(56),
  },
  {
    key: 'btc',
    kind: 'btc',
    chainId: BTC_DEST_CHAIN_ID,
    chainName: 'Bitcoin',
    symbol: 'BTC',
    name: 'Bitcoin',
    decimals: 8,
    icon: chainIconUrl(BTC_PICKER_CHAIN_ID),
    btcDest: {
      kind: 'utxo',
      chainId: BTC_DEST_CHAIN_ID,
      assetId: 'btc',
      assetSymbol: 'BTC',
      assetDecimals: 8,
    },
  },
]

export function findDestination(key) {
  return DESTINATIONS.find((d) => d.key === key) ?? DESTINATIONS[0]
}

// ---- Catálogo plano para el selector "Seleccionar moneda" ----
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const TOKEN_ICON_FILES = new Set(['usdc', 'usdt', 'dai', 'weth', 'wbtc', 'eth', 'bnb', 'pol', 'btc'])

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
  const address = d.kind === 'btc' ? ZERO_ADDRESS : d.usdcAddress
  return {
    key: d.key,
    chainId: d.kind === 'btc' ? BTC_PICKER_CHAIN_ID : d.chainId,
    chainKind: d.kind,
    networkName: d.chainName,
    symbol: d.symbol,
    name: d.name,
    address,
    isNative: d.kind === 'btc',
    tokenIcon: localTokenIcon(d.symbol, chain),
    chainIcon: localChainIcon(chain),
    destination: d,
  }
})
