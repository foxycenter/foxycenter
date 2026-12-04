import { useMemo } from 'react'
import { useConnect, useConnectors } from 'wagmi'
import { WALLETCONNECT_PROJECT_ID } from '../wagmi.js'
import { KNOWN_WALLETS, appUrl, matchConnector } from '../lib/wallets.js'

export { appUrl }

export function isMobileBrowser() {
  if (typeof navigator === 'undefined') return false
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)
}

export function hasInjectedProvider() {
  return typeof window !== 'undefined' && Boolean(window.ethereum)
}

export default function WalletSheet({ open, onClose }) {
  const connectors = useConnectors()
  const { connect, isPending, error, variables } = useConnect()
  const url = typeof window !== 'undefined' ? appUrl() : 'https://foxycenter.org'

  const rows = useMemo(() => {
    const available = connectors.filter((c) => c.id !== 'walletConnect')
    const used = new Set()
    const known = KNOWN_WALLETS.map((wallet) => {
      const connector = matchConnector(wallet, available)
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
  }, [connectors])

  if (!open) return null

  function connectWith(connector) {
    connect({ connector }, { onSuccess: () => onClose() })
  }

  function openDeepLink(href) {
    // Mismo toque del usuario, sin ventana nueva ni espera:
    // si no, el navegador bloquea el salto a la app.
    window.location.href = href
  }

  function openInstall(href) {
    if (isMobileBrowser()) {
      window.location.href = href
    } else {
      window.open(href, '_blank', 'noopener,noreferrer')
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

        <p className="sheet-lead">Elige una billetera para cotizar y firmar. FoxySwap no custodia tus fondos.</p>

        <ul className="sheet-list">
          {rows.map((wallet) => {
            const detected = Boolean(wallet.connector)
            const hasDeepLink = typeof wallet.deepLink === 'function'
            const canInstall = Boolean(wallet.installUrl)
            let subtitle = 'No detectada en este navegador'
            if (detected) subtitle = 'Detectada en este navegador'
            else if (hasDeepLink) subtitle = 'Abrir en la aplicación'
            else if (canInstall) subtitle = 'Instalar'
            return (
              <li key={wallet.id}>
                <button
                  type="button"
                  className="sheet-item"
                  disabled={isPending || (!detected && !hasDeepLink && !canInstall)}
                  onClick={() => {
                    if (detected) connectWith(wallet.connector)
                    else if (hasDeepLink) openDeepLink(wallet.deepLink(url))
                    else if (canInstall) openInstall(wallet.installUrl)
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

        {error && (
          <p className="error-text">
            {error?.code === 4001 || /reject/i.test(error?.message ?? '')
              ? 'Cancelaste la conexión en tu billetera.'
              : 'No se pudo conectar la billetera. Intenta de nuevo.'}
          </p>
        )}
        <p className="fine-print">FoxySwap nunca pide tu frase semilla ni tus claves privadas.</p>
      </div>
    </div>
  )
}
