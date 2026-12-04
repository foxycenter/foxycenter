// WalletConnect (Reown): enlaces para abrir la app de la billetera con el URI
// de emparejamiento. Formato estándar de WalletConnect / Reown AppKit:
//   <enlace nativo>/wc?uri=<encodeURIComponent(uri)>
// p. ej. trust://wc?uri=wc%3A...%402%3Frelay-protocol%3Dirn%26symKey%3D...
// En Android con navegadores que soportan intent:// se envuelve en un intent
// dirigido al paquete de la app, SIN respaldo a una web (nunca trustwallet.com).
import { androidIntent, detectEnvironment } from './browsers.js'

// Project ID público de Reown (proyecto "FoxySwap"). No es un secreto.
export const REOWN_PROJECT_ID = '0b9b4003a193cbbb96ff6ef31dfe8b5c'

// Enlaces móviles publicados por cada billetera en el registro de WalletConnect
// (explorer-api.walletconnect.com). `native` es un esquema propio: abre la app
// directamente. Coinbase no publica enlace nativo: se usa su App Link oficial
// go.cb-w.com/wc, que abre la app si está instalada.
export const WC_WALLET_LINKS = {
  trust: { native: 'trust://', androidPackage: 'com.wallet.crypto.trustapp' },
  metamask: { native: 'metamask://', androidPackage: 'io.metamask' },
  okx: { native: 'okex://main', androidPackage: 'com.okx.wallet' },
  bitget: { native: 'bitkeep://', androidPackage: 'com.bitkeep.wallet' },
  coinbase: { universal: 'https://go.cb-w.com', androidPackage: 'org.toshi' },
  rainbow: { native: 'rainbow://', androidPackage: 'me.rainbow' },
  zerion: { native: 'zerion://', androidPackage: 'io.zerion.android' },
  safepal: { native: 'safepalwallet://', androidPackage: 'io.safepal.wallet' },
  tokenpocket: { native: 'tpoutside://', androidPackage: 'vip.mytokenpocket' },
  binance: { native: 'bnc://app.binance.com/cedefi/' },
  rabby: { native: 'rabby://', androidPackage: 'com.debank.rabbymobile' },
  exodus: { native: 'exodus://' },
  // Phantom (EVM) en móvil solo funciona dentro de su navegador: sin enlace WC.
}

export function supportsWalletConnectLink(walletId) {
  return Boolean(WC_WALLET_LINKS[walletId])
}

function withSlash(base) {
  return base.endsWith('/') ? base : `${base}/`
}

// "<base>/wc?uri=<uri codificado>" (igual que CoreHelperUtil.formatNativeUrl de Reown).
export function wcLinkFromBase(base, wcUri) {
  return `${withSlash(base)}wc?uri=${encodeURIComponent(wcUri)}`
}

// Convierte un enlace nativo (scheme://ruta) en intent://ruta#Intent;scheme=...;package=...
export function nativeToAndroidIntent(nativeHref, androidPackage) {
  const match = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(nativeHref)
  if (!match) return nativeHref
  return androidIntent({ path: match[2], scheme: match[1], packageName: androidPackage })
}

// Devuelve el enlace para abrir la billetera con el URI de WalletConnect, o null
// si la billetera no tiene enlace WC (entonces se muestra el código QR).
export function walletConnectDeepLink(walletId, wcUri, ua) {
  const link = WC_WALLET_LINKS[walletId]
  if (!link || !wcUri) return null
  const env = detectEnvironment(ua)

  if (link.native) {
    const native = wcLinkFromBase(link.native, wcUri)
    if (env.os === 'android' && env.supportsIntent && link.androidPackage) {
      return nativeToAndroidIntent(native, link.androidPackage)
    }
    return native
  }

  if (link.universal) {
    const universal = wcLinkFromBase(link.universal, wcUri)
    if (env.os === 'android' && env.supportsIntent && link.androidPackage) {
      const path = universal.replace(/^https?:\/\//i, '')
      return androidIntent({ path, scheme: 'https', packageName: link.androidPackage })
    }
    return universal
  }
  return null
}
