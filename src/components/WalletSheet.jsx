import { useMemo } from 'react'
import { useConnect, useConnectors } from 'wagmi'

const METAMASK_LINK = 'https://metamask.app.link/dapp/foxycenter.org'
const TRUST_LINK = 'https://link.trustwallet.com/open_url?url=https://foxycenter.org'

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

  const list = useMemo(() => {
    const discovered = connectors.filter((c) => c.id !== 'injected')
    const injectedGeneric = connectors.filter((c) => c.id === 'injected')
    // Si hay billeteras anunciadas por EIP-6963, no repetimos el conector genérico.
    if (discovered.length > 0) return discovered
    return hasInjectedProvider() ? injectedGeneric : []
  }, [connectors])

  if (!open) return null
  const mobile = isMobileBrowser()

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Conectar billetera" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>Conectar billetera</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        {list.length > 0 ? (
          <ul className="sheet-list">
            {list.map((c) => (
              <li key={c.uid ?? c.id}>
                <button
                  type="button"
                  className="sheet-item"
                  disabled={isPending}
                  onClick={() =>
                    connect(
                      { connector: c },
                      {
                        onSuccess: () => onClose(),
                      },
                    )
                  }
                >
                  {c.icon ? <img src={c.icon} alt="" className="chain-icon" /> : <span className="chain-icon placeholder" />}
                  <span className="sheet-item-text">
                    <span className="sheet-item-label">{c.name}</span>
                  </span>
                  {isPending && variables?.connector?.uid === c.uid && <span className="spinner" />}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="wallet-empty">
            <p>No detectamos una billetera en este navegador.</p>
            {mobile ? (
              <>
                <p className="muted">Abre FoxySwap dentro de la aplicación de tu billetera:</p>
                <a className="btn btn-primary btn-block" href={METAMASK_LINK} target="_blank" rel="noopener noreferrer">
                  Abrir en MetaMask
                </a>
                <a className="btn btn-secondary btn-block" href={TRUST_LINK} target="_blank" rel="noopener noreferrer">
                  Abrir en Trust Wallet
                </a>
              </>
            ) : (
              <p className="muted">Instala una extensión como MetaMask, Trust Wallet, Rabby, Coinbase Wallet u OKX y vuelve a cargar la página.</p>
            )}
          </div>
        )}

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
