// Conecta el registro de diagnóstico (lib/connDiag.js) a los eventos del
// navegador, de wagmi y de WalletConnect. Solo LEE eventos: no cambia nada.
import { last4, logDiag } from './connDiag.js'
import { describeErrorChain } from './errorChain.js'

function navigationType() {
  try {
    const nav = performance.getEntriesByType?.('navigation')?.[0]
    return nav?.type || 'unknown'
  } catch {
    return 'unknown'
  }
}

function errInfo(e) {
  if (!e) return {}
  return { code: e.code ?? e?.cause?.code ?? '', msg: e.shortMessage || e.message || String(e) }
}

let installed = false

export function installConnectionDiagnostics(config, extra = {}) {
  if (installed || typeof window === 'undefined') return
  installed = true

  logDiag('load', {
    nav: navigationType(),
    // Chrome: true si la pestaña fue descartada en segundo plano y se recargó.
    discarded: typeof document !== 'undefined' && 'wasDiscarded' in document ? Boolean(document.wasDiscarded) : 'n/a',
    hist: window.history?.length ?? 0,
    ref: document.referrer ? new URL(document.referrer).host : '',
    path: window.location.pathname + (window.location.search ? '?…' : ''),
    ...extra,
  })

  document.addEventListener('visibilitychange', () => logDiag('visibility', { state: document.visibilityState }))
  window.addEventListener('pageshow', (e) => logDiag('pageshow', { persisted: Boolean(e.persisted) }))
  window.addEventListener('pagehide', (e) => logDiag('pagehide', { persisted: Boolean(e.persisted) }))
  document.addEventListener('freeze', () => logDiag('freeze'))
  document.addEventListener('resume', () => logDiag('resume-page'))
  window.addEventListener('online', () => logDiag('net', { online: true }))
  window.addEventListener('offline', () => logDiag('net', { online: false }))
  // Otra pestaña tocó la sesión compartida (solo el nombre de la clave).
  window.addEventListener('storage', (e) => {
    const k = String(e.key ?? '')
    if (k === 'wagmi.store' || k.startsWith('foxyswap.wc.') || k.startsWith('foxyswap.handoff') || k.startsWith('wc@2:') || k === '') {
      logDiag('other-tab', { item: k.startsWith('wc@2:') ? 'wc@2:*' : k || '(clear)', removed: e.newValue == null })
    }
  })

  // wagmi: estado de la conexión.
  if (config?.subscribe) {
    const keyOf = (st) => {
      const c = st.current ? st.connections.get(st.current) : null
      return JSON.stringify([st.status, c?.connector?.id ?? '', c?.chainId ?? '', c?.accounts?.length ?? 0, last4(c?.accounts?.[0])])
    }
    let prev = keyOf(config.state)
    logDiag('wagmi', { state: prev })
    config.subscribe(
      (st) => keyOf(st),
      (next) => {
        if (next === prev) return
        prev = next
        const [status, connector, chainId, n, addr4] = JSON.parse(next)
        logDiag('wagmi', { status, connector, chainId, n, addr4 })
      },
    )
  }

  // WalletConnect: eventos del proveedor, del cliente y del relay.
  const wc = config?.connectors?.find?.((c) => c.id === 'walletConnect')
  if (!wc?.getProvider) return
  wc.getProvider()
    .then((provider) => {
      if (!provider) return
      logDiag('wc-init', { session: Boolean(provider.session), n: provider.accounts?.length ?? 0, chainId: provider.chainId ?? '' })
      const on = (name, fn) => {
        try { provider.on?.(name, fn) } catch { /* ignorar */ }
      }
      on('session_delete', () => logDiag('wc', { ev: 'session_delete' }))
      on('session_update', () => logDiag('wc', { ev: 'session_update' }))
      on('session_event', (e) => logDiag('wc', { ev: 'session_event', name: e?.params?.event?.name ?? '' }))
      on('disconnect', (e) => logDiag('wc', { ev: 'disconnect', ...errInfo(e) }))
      on('connect', () => logDiag('wc', { ev: 'connect' }))
      on('chainChanged', (c) => logDiag('wc', { ev: 'chainChanged', chainId: Number(c) || String(c) }))
      on('accountsChanged', (a) => logDiag('wc', { ev: 'accountsChanged', n: Array.isArray(a) ? a.length : 0, addr4: last4(a?.[0]) }))
      on('display_uri', () => logDiag('wc', { ev: 'display_uri' }))
      const client = provider.signer?.client
      try { client?.on?.('session_expire', () => logDiag('wc', { ev: 'session_expire' })) } catch { /* ignorar */ }
      try { client?.on?.('session_request_expire', () => logDiag('wc', { ev: 'request_expire' })) } catch { /* ignorar */ }
      const relayer = client?.core?.relayer
      try {
        relayer?.on?.('relayer_connect', () => logDiag('relay', { ev: 'connect' }))
        relayer?.on?.('relayer_disconnect', () => logDiag('relay', { ev: 'socket-closed' }))
        relayer?.on?.('relayer_error', (e) => logDiag('relay', { ev: 'error', ...errInfo(e) }))
        relayer?.on?.('relayer_connection_stalled', () => logDiag('relay', { ev: 'stalled' }))
      } catch {
        // ignorar
      }
    })
    .catch((e) => logDiag('wc-init', { ok: false, ...errInfo(e) }))
}

// Para los catch del flujo de firma: etapa + nombre/código/mensaje + cadena de causas
// (c1..c3: motivo real de la billetera), todo sanitizado.
export function logRequestError(stage, error) {
  logDiag('request-error', { stage, ...describeErrorChain(error) })
}
