import { useEffect, useMemo, useRef, useState } from 'react'
import { useConnect, useConnectors } from 'wagmi'
import { WALLETCONNECT_PROJECT_ID } from '../wagmi.js'
import {
  detectEnvironment,
  isMobile,
  copyText,
  openInChromeHref,
  isAndroid,
} from '../lib/browsers.js'
import { KNOWN_WALLETS, PLAY, appUrl, connectorForWallet } from '../lib/wallets.js'
import {
  describeEnvironment,
  describeProviders,
  getRequestProvider,
  hasInjectedProvider,
  mustUseInjectedPath,
  requestAccounts,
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

  useEffect(() => {
    return () => {
      if (pendingTimer.current) {
        clearTimeout(pendingTimer.current.timeout)
        document.removeEventListener('visibilitychange', pendingTimer.current.onVis)
      }
    }
  }, [])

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

  async function copyPage() {
    const ok = await copyText(url)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Conectar billetera" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>Conectar billetera</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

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
            let subtitle = 'No detectada en este navegador'
            if (detected || inThisWallet) subtitle = inThisWallet ? 'Estás en esta aplicación' : 'Detectada en este navegador'
            else if (inApp) subtitle = 'Ábrela en Chrome para conectar'
            else if (hasDeepLink) subtitle = 'Abrir en la aplicación'
            else if (canInstall) subtitle = 'Instalar'
            const blockedInApp = inApp && !detected && !inThisWallet
            return (
              <li key={wallet.id}>
                <button
                  type="button"
                  className="sheet-item"
                  disabled={isPending || blockedInApp || (!detected && !inThisWallet && !hasDeepLink && !canInstall)}
                  onClick={async () => {
                    // Dentro de una billetera (Trust, etc.) o un WebView, o si hay provider
                    // inyectado: pedir cuentas al provider. Nunca deep link.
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
            <button type="button" className="sheet-item is-disabled" disabled title="Disponible cuando se configure el identificador de proyecto">
              <span className="wallet-mark wallet-mark-wc" aria-hidden="true">W</span>
              <span className="sheet-item-text">
                <span className="sheet-item-label">WalletConnect {WALLETCONNECT_PROJECT_ID ? '' : '(próximamente)'}</span>
                <span className="sheet-item-sub">
                  {WALLETCONNECT_PROJECT_ID ? 'Conectar con código QR' : 'Aún no está habilitado en FoxySwap'}
                </span>
              </span>
            </button>
          </li>
        </ul>

        {(connectError || auto.connectError || error) && (
          <p className="error-text" role="alert">
            {connectError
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
