import { useEffect, useMemo, useRef, useState } from 'react'
import { useConnect, useConnectors } from 'wagmi'
import QRCode from 'qrcode'
import { WALLETCONNECT_PROJECT_ID } from '../wagmi.js'
import {
  detectEnvironment,
  isMobile,
  copyText,
  openInChromeHref,
  isAndroid,
} from '../lib/browsers.js'
import { KNOWN_WALLETS, PLAY, appUrl, connectorForWallet } from '../lib/wallets.js'
import { supportsWalletConnectLink, walletConnectDeepLink } from '../lib/walletconnect.js'
import { markWalletConnectPairingStarted, markWalletRequestSent, repairProviderAccounts, resumeWalletConnectSession } from '../lib/walletConnectResume.js'
import { wagmiConfig } from '../wagmi.js'
import { logDiag } from '../lib/connDiag.js'
import { allowWalletConnection } from '../lib/connectGate.js'
import { rememberWalletConnectWallet } from '../lib/wcRequestRedirect.js'
import {
  isWalletConnectOriginDenied,
  walletConnectUriFailureMessage,
  watchWalletConnectOriginDenied,
} from '../lib/wcOriginDenied.js'
import { clearStaleWalletConnectData, probeWalletConnectStorage } from '../lib/wcStorage.js'
import {
  WC_URI_TIMEOUT_MS,
  clearWcRetry,
  consumeWcRetry,
  nextStepAfterUriTimeout,
  writeWcRetry,
} from '../lib/wcUriTimeout.js'
import {
  describeEnvironment,
  describeProviders,
  getRequestProvider,
  hasInjectedProvider,
  mustUseInjectedPath,
  requestAccounts,
  shouldConnectWithConnector,
  shouldTreatAsInApp,
  waitForRequestProvider,
} from '../lib/injected.js'
import InAppBrowserBanner from './InAppBrowserBanner.jsx'

export { appUrl }

export function isMobileBrowser() {
  return isMobile()
}

export { hasInjectedProvider }

const FALLBACK_MS = 2000
// El proveedor de WalletConnect normalmente está listo en < 1 s. Si no responde
// en este plazo, se revisa si la base de datos está bloqueada (otra pestaña).
const PROVIDER_WAIT_MS = 4000
const TIMED_OUT = Symbol('timeout')

function withTimeout(promise, ms) {
  let timer
  return Promise.race([
    Promise.resolve(promise).catch(() => null),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

export default function WalletSheet({ open, onClose, autoConnect }) {
  const connectors = useConnectors()
  const { connect, isPending, error, variables } = useConnect()
  const url = typeof window !== 'undefined' ? appUrl() : 'https://foxycenter.org'
  const auto = autoConnect || {}
  const env = useMemo(() => detectEnvironment(), [])
  const walletBrowserId = auto.walletId
  const inApp = !walletBrowserId && (env.kind === 'inapp' || shouldTreatAsInApp())
  const [fallback, setFallback] = useState(null)
  const [copied, setCopied] = useState(false)
  const [connectError, setConnectError] = useState('')
  const pendingTimer = useRef(null)

  // --- WalletConnect ---
  const wcConnector = useMemo(() => connectors.find((c) => c.id === 'walletConnect') ?? null, [connectors])
  const wcEnabled = Boolean(WALLETCONNECT_PROJECT_ID && wcConnector)
  // wc = { wallet: billetera elegida | null (fila WalletConnect), uri, opened }
  const [wc, setWc] = useState(null)
  const [wcError, setWcError] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [copiedUri, setCopiedUri] = useState(false)
  const wcAttempt = useRef(0)
  const wcPending = useRef(false)
  const wcUriRef = useRef('')
  const wcUriTimer = useRef(null)
  const wcOriginWatch = useRef(null)
  const wcOriginDenied = useRef(false)
  // true si esta carga viene del reintento automático (no repetir el reload).
  const wcAutoRetried = useRef(false)
  const [wcUriFailed, setWcUriFailed] = useState(false)
  const [wcUriFailReason, setWcUriFailReason] = useState('')
  // Más de 8 s sin enlace: se muestra «Reintentar» sin esperar al límite de 15 s.
  const [wcSlow, setWcSlow] = useState(false)
  const wcSlowTimer = useRef(null)
  const mobile = isMobile()

  useEffect(() => {
    return () => {
      if (pendingTimer.current) {
        clearTimeout(pendingTimer.current.timeout)
        document.removeEventListener('visibilitychange', pendingTimer.current.onVis)
      }
    }
  }, [])

  // Al cerrar la hoja se descarta la vista de WalletConnect (la conexión en
  // curso sigue: si la billetera aprueba, wagmi conecta igual).
  useEffect(() => {
    if (!open) {
      setWc(null)
      setWcError('')
      setWcUriFailed(false)
      setWcUriFailReason('')
      wcOriginDenied.current = false
      wcOriginWatch.current?.()
      wcOriginWatch.current = null
      if (wcUriTimer.current) {
        clearTimeout(wcUriTimer.current)
        wcUriTimer.current = null
      }
    }
  }, [open])

  // URI de emparejamiento que emite el conector de WalletConnect.
  useEffect(() => {
    const onMessage = ({ type, data }) => {
      if (type === 'display_uri' && typeof data === 'string') {
        logDiag('pairing', { ev: 'uri-ready' })
        setWcSlow(false)
        wcUriRef.current = data
        if (wcUriTimer.current) {
          clearTimeout(wcUriTimer.current)
          wcUriTimer.current = null
        }
        setWcUriFailed(false)
        setWc((prev) => (prev ? { ...prev, uri: data } : prev))
      }
    }
    const emitter = wcConnector?.emitter
    if (!emitter) return undefined
    emitter.on('message', onMessage)
    return () => emitter.off('message', onMessage)
  }, [wcConnector])

  // Tras el reintento automático (recarga), vuelve a abrir el panel de la
  // billetera elegida y genera un enlace nuevo.
  useEffect(() => {
    const retry = consumeWcRetry()
    if (!retry) return
    wcAutoRetried.current = Boolean(retry.auto)
    const wallet = retry.walletId ? KNOWN_WALLETS.find((w) => w.id === retry.walletId) ?? null : null
    setWc({ wallet, uri: '' })
    beginWalletConnectPairing(wallet)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const showQr = Boolean(wc && (!mobile || !wc.wallet || !supportsWalletConnectLink(wc.wallet.id)))

  useEffect(() => {
    let cancelled = false
    if (!wc?.uri || !showQr) {
      setQrDataUrl('')
      return undefined
    }
    QRCode.toDataURL(wc.uri, { margin: 1, width: 260, errorCorrectionLevel: 'M' })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('')
      })
    return () => {
      cancelled = true
    }
  }, [wc?.uri, showQr])

  const rows = useMemo(() => {
    const available = connectors.filter((c) => c.id !== 'walletConnect')
    const used = new Set()
    const known = KNOWN_WALLETS.map((wallet) => {
      const connector = connectorForWallet(wallet, available, walletBrowserId)
      if (connector) used.add(connector.uid ?? connector.id)
      return { ...wallet, connector }
    })
    const extras = available
      .filter((c) => c.id !== 'injected' && !used.has(c.uid ?? c.id))
      .map((connector) => ({
        id: connector.id,
        name: connector.name || 'Billetera del navegador',
        rdns: [],
        connector,
        icon: connector.icon,
      }))
    return [...known, ...extras]
  }, [connectors, walletBrowserId])

  if (!open) return null

  function connectWith(connector) {
    allowWalletConnection()
    connect({ connector }, { onSuccess: () => onClose() })
  }

  function clearPending() {
    if (!pendingTimer.current) return
    clearTimeout(pendingTimer.current.timeout)
    document.removeEventListener('visibilitychange', pendingTimer.current.onVis)
    pendingTimer.current = null
  }

  function openDeepLink(href, wallet) {
    // Última barrera: dentro de una billetera / WebView nunca se sale a un deep link.
    if (mustUseInjectedPath({ walletBrowserId })) {
      setConnectError(`No se encontró la billetera inyectada. ${describeEnvironment()}`)
      return
    }
    // Navegación de nivel superior en el mismo toque, sin espera previa.
    window.location.href = href
    let left = typeof document !== 'undefined' && document.hidden
    const onVis = () => {
      if (document.hidden) left = true
    }
    document.addEventListener('visibilitychange', onVis)
    const timeout = setTimeout(() => {
      document.removeEventListener('visibilitychange', onVis)
      pendingTimer.current = null
      if (left || document.hidden) return
      setFallback({
        name: wallet.name,
        installUrl: (isAndroid() && PLAY[wallet.id]) || wallet.installUrl || href,
        pageUrl: url,
      })
    }, FALLBACK_MS)
    pendingTimer.current = { timeout, onVis }
  }

  function openInstall(href) {
    if (mustUseInjectedPath({ walletBrowserId })) {
      setConnectError(`No se encontró la billetera inyectada. ${describeEnvironment()}`)
      return
    }
    if (isMobile()) window.location.href = href
    else window.open(href, '_blank', 'noopener,noreferrer')
  }

  // Inicia (o reutiliza) un emparejamiento WalletConnect. `wallet` es la
  // billetera elegida en la lista, o null si se tocó la fila «WalletConnect».
  function clearUriTimer() {
    if (wcUriTimer.current) {
      clearTimeout(wcUriTimer.current)
      wcUriTimer.current = null
    }
    if (wcSlowTimer.current) {
      clearTimeout(wcSlowTimer.current)
      wcSlowTimer.current = null
    }
    setWcSlow(false)
  }

  // «Reintentar»: reinicio completo. Limpia sesiones/emparejamientos viejos (sin
  // borrar la base, que bloquearía otras pestañas) y recarga: la página nueva
  // crea un proveedor WalletConnect nuevo y genera un enlace nuevo. Nada aquí
  // puede quedarse esperando: si el proveedor no responde, se sigue sin él.
  async function retryWalletConnectAfterTimeout(wallet, { auto }) {
    logDiag('pairing', { ev: 'retry-reload', auto: Boolean(auto) })
    clearUriTimer()
    wcPending.current = false
    wcUriRef.current = ''
    writeWcRetry({ walletId: wallet?.id ?? null, auto })
    const provider = await withTimeout(wcConnector?.getProvider?.(), 1500)
    await withTimeout(clearStaleWalletConnectData(provider === TIMED_OUT ? null : provider), 4000)
    window.location.reload()
  }

  function armUriTimeout(wallet) {
    clearUriTimer()
    wcSlowTimer.current = setTimeout(() => {
      wcSlowTimer.current = null
      if (!wcUriRef.current) {
        logDiag('pairing', { ev: 'slow-8s' })
        setWcSlow(true)
      }
    }, 8000)
    wcUriTimer.current = setTimeout(() => {
      wcUriTimer.current = null
      logDiag('pairing', { ev: 'uri-timeout', hasUri: Boolean(wcUriRef.current) })
      const step = nextStepAfterUriTimeout({
        hasUri: Boolean(wcUriRef.current),
        alreadyAutoRetried: wcAutoRetried.current,
        originDenied: wcOriginDenied.current,
      })
      if (step === 'auto-retry') {
        retryWalletConnectAfterTimeout(wallet, { auto: true })
      } else if (step === 'show-error') {
        wcPending.current = false
        setWcUriFailed(true)
      }
    }, WC_URI_TIMEOUT_MS)
  }

  async function beginWalletConnectPairing(wallet) {
    // Un intento anterior que nunca generó el enlace no debe bloquear uno nuevo.
    if (wcPending.current && wcUriRef.current) return
    logDiag('pairing', { ev: 'start', wallet: wallet?.id ?? 'wc' })
    const attempt = ++wcAttempt.current
    wcPending.current = true
    setWcUriFailed(false)
    setWcUriFailReason('')
    wcOriginDenied.current = false
    wcOriginWatch.current?.()
    wcOriginWatch.current = null
    wcUriRef.current = ''
    // Los temporizadores («Reintentar» a los 8 s, error a los 15 s) se arman
    // ANTES de cualquier espera: aunque el proveedor no responda nunca, el
    // usuario siempre ve «Reintentar».
    armUriTimeout(wallet)
    const failNow = (reason) => {
      if (wcAttempt.current !== attempt || wcUriRef.current) return
      wcPending.current = false
      clearUriTimer()
      setWcUriFailReason(reason)
      setWcUriFailed(true)
    }
    // ¿Ya hay una sesión aprobada en esta pestaña (se cayó la conexión de la
    // página, no la de la billetera)? El usuario tocó conectar: se restaura esa
    // sesión en vez de generar un enlace nuevo que puede quedarse colgado.
    const provider = await withTimeout(wcConnector?.getProvider?.(), PROVIDER_WAIT_MS)
    if (wcAttempt.current !== attempt) return
    if (provider === TIMED_OUT) {
      const storage = await probeWalletConnectStorage()
      logDiag('pairing', { ev: 'provider-timeout', storage })
      if (storage === 'blocked') {
        failNow('storage-blocked')
        return
      }
      // Si la base responde, se sigue: connect() espera al proveedor y los
      // temporizadores cubren el caso en que tampoco llegue.
    } else if (provider?.session) {
      try {
        repairProviderAccounts(provider)
        const ok = await resumeWalletConnectSession(wagmiConfig).catch(() => false)
        logDiag('pairing', { ev: 'reuse-session', ok })
        if (wcAttempt.current !== attempt) return
        if (ok) {
          wcPending.current = false
          clearUriTimer()
          setWc(null)
          onClose()
          return
        }
      } catch {
        // sigue con un emparejamiento normal
      }
    }
    // Marca el inicio del emparejamiento: si Chrome recarga la pestaña mientras
    // el usuario aprueba en la billetera, al volver se recupera la sesión aprobada.
    markWalletConnectPairingStarted()
    // Copia compartida entre pestañas (5 min): si Trust te devuelve en una pestaña
    // nueva, esa pestaña restaura la sesión que apruebes (no borra nada).
    markWalletRequestSent()
    allowWalletConnection()
    // Para que cada firma/aprobación abra esta misma billetera en el celular.
    rememberWalletConnectWallet(mobile ? wallet?.id ?? null : null)
    const onOriginDenied = () => {
      if (wcUriRef.current) return
      wcOriginDenied.current = true
      setWcUriFailReason('origin-denied')
      setWcUriFailed(true)
      wcPending.current = false
      clearUriTimer()
    }
    wcConnector?.getProvider?.().then((p) => {
      if (!p || wcUriRef.current) return
      wcOriginWatch.current = watchWalletConnectOriginDenied(p, onOriginDenied)
    }).catch(() => {})
    connect(
      { connector: wcConnector },
      {
        onSuccess: () => {
          logDiag('pairing', { ev: 'connected' })
          wcPending.current = false
          clearUriTimer()
          clearWcRetry()
          if (wcAttempt.current === attempt) setWc(null)
          onClose()
        },
        onError: (err) => {
          wcPending.current = false
          logDiag('pairing', { ev: 'error', code: err?.code ?? '', msg: err?.shortMessage || err?.message || '' })
          if (wcAttempt.current !== attempt) return
          clearUriTimer()
          if (!wcUriRef.current) {
            // Falló antes de generar el enlace: se muestra en el panel con «Reintentar».
            const denied = isWalletConnectOriginDenied(err)
            if (denied) {
              wcOriginDenied.current = true
              setWcUriFailReason('origin-denied')
            }
            setWcUriFailed(true)
            return
          }
          const rejected = err?.code === 4001 || /reject|reset|denied/i.test(err?.message ?? '')
          setWcError(
            rejected
              ? 'La conexión se canceló o venció. Toca tu billetera para intentar de nuevo.'
              : `No se pudo conectar con WalletConnect: ${err?.shortMessage || err?.message || 'error desconocido'}`,
          )
          setWc(null)
        },
      },
    )
  }

  function startWalletConnect(wallet) {
    setConnectError('')
    setWcError('')
    setWcUriFailed(false)
    setWcUriFailReason('')
    clearPending()
    setFallback(null)
    // Si ya hay un emparejamiento en curso con enlace, se reutiliza su URI.
    const reuse = wcPending.current && wcUriRef.current
    setWc({ wallet, uri: reuse ? wcUriRef.current : '' })
    if (!reuse) wcUriRef.current = ''
    beginWalletConnectPairing(wallet)
  }

  const wcHref = wc?.uri && wc.wallet && mobile ? walletConnectDeepLink(wc.wallet.id, wc.uri) : null

  async function copyPage() {
    const ok = await copyText(url)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  async function copyUri() {
    if (!wc?.uri) return
    const ok = await copyText(wc.uri)
    if (ok) {
      setCopiedUri(true)
      setTimeout(() => setCopiedUri(false), 2000)
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Conectar billetera" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>{wc ? (wc.wallet ? `Conectar ${wc.wallet.name}` : 'WalletConnect') : 'Conectar billetera'}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        {wc ? (
          <div className="wc-panel">
            {mobile && wc.wallet && supportsWalletConnectLink(wc.wallet.id) ? (
              <>
                <p className="sheet-lead">
                  {wcUriFailed && !wc.uri
                    ? `No se pudo preparar la conexión con ${wc.wallet.name}.`
                    : wcHref
                      ? `Toca «Abrir ${wc.wallet.name}», aprueba la conexión en la app y vuelve a esta pestaña de Chrome.`
                      : `Preparando la conexión con ${wc.wallet.name}…`}
                </p>
                {wcUriFailed && !wc.uri ? (
                  <div className="wc-failed" role="alert">
                    <p className="error-text">
                      {walletConnectUriFailureMessage(wcUriFailReason)}
                    </p>
                    <button
                      type="button"
                      className="btn btn-wallet is-cta"
                      onClick={() => retryWalletConnectAfterTimeout(wc.wallet, { auto: true })}
                    >
                      Reintentar
                    </button>
                  </div>
                ) : wcHref ? (
                  <a className="btn btn-wallet is-cta wc-open-btn" href={wcHref}>
                    Abrir {wc.wallet.name}
                  </a>
                ) : (
                  <>
                    <div className="wc-loading"><span className="spinner" /> Generando enlace seguro…</div>
                    {wcSlow && (
                      <div className="wc-slow" role="status">
                        <p className="fine-print">Está tardando más de lo normal.</p>
                        <button
                          type="button"
                          className="btn btn-wallet is-cta"
                          onClick={() => retryWalletConnectAfterTimeout(wc.wallet, { auto: false })}
                        >
                          Reintentar
                        </button>
                      </div>
                    )}
                  </>
                )}
                {!(wcUriFailed && !wc.uri) && (
                  <p className="inwallet-connect-hint">
                    Esperando tu aprobación en {wc.wallet.name}… <span className="spinner" />
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="sheet-lead">
                  {mobile
                    ? 'Abre tu billetera, busca el escáner de WalletConnect y escanea este código.'
                    : 'Escanea este código con la app de tu billetera (WalletConnect) en el celular.'}
                </p>
                {wcUriFailed && !wc.uri ? (
                  <div className="wc-failed" role="alert">
                    <p className="error-text">
                      {walletConnectUriFailureMessage(wcUriFailReason, { qr: true })}
                    </p>
                    <button
                      type="button"
                      className="btn btn-wallet is-cta"
                      onClick={() => retryWalletConnectAfterTimeout(wc.wallet, { auto: true })}
                    >
                      Reintentar
                    </button>
                  </div>
                ) : qrDataUrl ? (
                  <img className="wc-qr" src={qrDataUrl} alt="Código QR de WalletConnect" />
                ) : (
                  <div className="wc-loading"><span className="spinner" /> Generando código QR…</div>
                )}
                {wc.uri && (
                  <button type="button" className="btn btn-secondary" onClick={copyUri}>
                    {copiedUri ? 'Código copiado' : 'Copiar código WalletConnect'}
                  </button>
                )}
                <p className="inwallet-connect-hint">
                  Esperando tu aprobación en la billetera… <span className="spinner" />
                </p>
              </>
            )}
            <button
              type="button"
              className="btn btn-secondary wc-back"
              onClick={() => {
                setWc(null)
                setWcError('')
              }}
            >
              ← Elegir otra billetera
            </button>
          </div>
        ) : (
          <>
            {inApp && <InAppBrowserBanner url={url} compact />}

            {walletBrowserId && !inApp && (
              <p className="sheet-lead">Estás en la aplicación. Toca esa billetera para conectar.</p>
            )}

            {!inApp && !walletBrowserId && (
              <p className="sheet-lead">Elige una billetera para cotizar y firmar. FoxySwap no custodia tus fondos.</p>
            )}

            {fallback && (
              <div className="deeplink-fallback" role="status">
                <p className="inapp-banner-title">No se abrió {fallback.name}</p>
                <p className="inapp-banner-text">
                  Si la aplicación no se abrió, instálala o abre esta página en Chrome y vuelve a intentar.
                </p>
                <div className="inapp-banner-actions">
                  {isAndroid() && (
                    <button type="button" className="btn btn-wallet is-cta" onClick={() => { window.location.href = openInChromeHref(url) }}>
                      Abrir en Chrome
                    </button>
                  )}
                  {fallback.installUrl && (
                    <button type="button" className="btn btn-secondary" onClick={() => openInstall(fallback.installUrl)}>
                      Instalar app
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary" onClick={copyPage}>
                    {copied ? 'Enlace copiado' : 'Copiar enlace'}
                  </button>
                </div>
              </div>
            )}

            <ul className="sheet-list">
              {rows.map((wallet) => {
                const detected = Boolean(wallet.connector)
                const inThisWallet = walletBrowserId === wallet.id
                const hasDeepLink = typeof wallet.deepLink === 'function'
                const canInstall = Boolean(wallet.installUrl)
                // WalletConnect cuando no hay extensión/provider ni estamos dentro de una billetera.
                // Phantom (EVM) en móvil no soporta WalletConnect: conserva su enlace anterior.
                const useWc = wcEnabled && !detected && !inThisWallet && !walletBrowserId && !inApp
                  && (!mobile || supportsWalletConnectLink(wallet.id))
                let subtitle = 'No detectada en este navegador'
                if (detected || inThisWallet) subtitle = inThisWallet ? 'Estás en esta aplicación' : 'Detectada en este navegador'
                else if (inApp) subtitle = 'Ábrela en Chrome para conectar'
                else if (useWc) subtitle = mobile && supportsWalletConnectLink(wallet.id) ? 'Abrir la app con WalletConnect' : 'Conectar con WalletConnect (QR)'
                else if (hasDeepLink) subtitle = 'Abrir en la aplicación'
                else if (canInstall) subtitle = 'Instalar'
                const blockedInApp = inApp && !detected && !inThisWallet
                return (
                  <li key={wallet.id}>
                    <button
                      type="button"
                      className="sheet-item"
                      disabled={blockedInApp || (!detected && !inThisWallet && !hasDeepLink && !canInstall && !useWc)}
                      onClick={async () => {
                        // Dentro de una billetera (Trust, etc.) o un WebView, o si hay provider
                        // inyectado: pedir cuentas al provider. Nunca deep link.
                        if (shouldConnectWithConnector({ connector: wallet.connector, inThisWallet, walletBrowserId })) {
                          setConnectError('')
                          connectWith(wallet.connector)
                          return
                        }
                        const injectedPath = mustUseInjectedPath({ walletBrowserId })
                          || inThisWallet
                          || Boolean(wallet.connector)
                        if (injectedPath) {
                          setConnectError('')
                          // Si el provider ya está, se pide en el mismo toque (gesto del usuario).
                          let target = getRequestProvider(wallet.id) || getRequestProvider()
                          if (!target) target = await waitForRequestProvider({ timeout: 3000, prefer: wallet.id })
                          if (!target) {
                            setConnectError(`No se encontró la billetera inyectada. ${describeEnvironment()}`)
                            return
                          }
                          allowWalletConnection()
                          try {
                            await requestAccounts(target)
                            const connector = wallet.connector
                              || auto.connector
                              || connectors.find((c) => c.id === 'injected')
                            if (connector) connectWith(connector)
                          } catch (err) {
                            setConnectError(err?.message || `No se pudo conectar. ${describeProviders()}`)
                          }
                          return
                        }
                        if (inApp) return
                        if (useWc) {
                          startWalletConnect(wallet)
                          return
                        }
                        if (hasDeepLink) {
                          clearPending()
                          setFallback(null)
                          openDeepLink(wallet.deepLink(url), wallet)
                        } else if (canInstall) openInstall(wallet.installUrl)
                      }}
                    >
                      {wallet.icon ? (
                        <img src={wallet.icon} alt="" className="wallet-icon" />
                      ) : (
                        <span className="wallet-mark" aria-hidden="true">
                          {(wallet.name || '?').slice(0, 1)}
                        </span>
                      )}
                      <span className="sheet-item-text">
                        <span className="sheet-item-label">{wallet.name}</span>
                        <span className="sheet-item-sub">{subtitle}</span>
                      </span>
                      {isPending && variables?.connector?.uid === wallet.connector?.uid && <span className="spinner" />}
                    </button>
                  </li>
                )
              })}
              <li>
                <button
                  type="button"
                  className={`sheet-item ${wcEnabled ? '' : 'is-disabled'}`}
                  disabled={!wcEnabled}
                  title={wcEnabled ? 'Conectar con WalletConnect' : 'Disponible cuando se configure el identificador de proyecto'}
                  onClick={() => {
                    if (wcEnabled) startWalletConnect(null)
                  }}
                >
                  <span className="wallet-mark wallet-mark-wc" aria-hidden="true">W</span>
                  <span className="sheet-item-text">
                    <span className="sheet-item-label">WalletConnect {wcEnabled ? '' : '(próximamente)'}</span>
                    <span className="sheet-item-sub">
                      {wcEnabled ? 'Conectar con código QR o cualquier billetera' : 'Aún no está habilitado en FoxySwap'}
                    </span>
                  </span>
                </button>
              </li>
            </ul>
          </>
        )}

        {(connectError || wcError || auto.connectError || error) && (
          <p className="error-text" role="alert">
            {connectError
              || wcError
              || auto.connectError
              || (error?.code === 4001 || /reject/i.test(error?.message ?? '')
                ? 'Cancelaste la conexión en tu billetera.'
                : error?.message || 'No se pudo conectar la billetera. Intenta de nuevo.')}
          </p>
        )}
        <p className="fine-print">FoxySwap nunca pide tu frase semilla ni tus claves privadas.</p>
      </div>
    </div>
  )
}
