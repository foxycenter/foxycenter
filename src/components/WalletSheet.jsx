import { useMemo } from 'react'
import { useConnect, useConnectors } from 'wagmi'
import { WALLETCONNECT_PROJECT_ID } from '../wagmi.js'

export function isMobileBrowser() {
  if (typeof navigator === 'undefined') return false
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)
}

export function hasInjectedProvider() {
  return typeof window !== 'undefined' && Boolean(window.ethereum)
}

// En previews usamos el origen actual para que la billetera abra esta misma página.
export function appUrl() {
  if (typeof window === 'undefined') return 'https://foxycenter.org'
  const host = window.location.hostname
  if (host === 'foxycenter.org' || host === 'www.foxycenter.org') return 'https://foxycenter.org'
  return `${window.location.origin}${window.location.pathname.replace(/\/$/, '') || ''}`
}

export function metamaskDeepLink(url = appUrl()) {
  return `https://metamask.app.link/dapp/${String(url).replace(/^https?:\/\//, '')}`
}

export function trustDeepLink(url = appUrl()) {
  return `https://link.trustwallet.com/open_url?url=${encodeURIComponent(url)}`
}

const KNOWN_WALLETS = [
  {
    id: 'metamask',
    name: 'MetaMask',
    rdns: ['io.metamask', 'io.metamask.mobile'],
    deepLink: (url) => metamaskDeepLink(url),
  },
  {
    id: 'trust',
    name: 'Trust Wallet',
    rdns: ['com.trustwallet.app', 'com.trustwallet'],
    deepLink: (url) => trustDeepLink(url),
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    rdns: ['com.coinbase.wallet'],
    deepLink: (url) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url)}`,
  },
  {
    id: 'okx',
    name: 'OKX',
    rdns: ['com.okex.wallet', 'com.okx.wallet'],
    deepLink: (url) =>
      `https://www.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`)}`,
  },
  {
    id: 'rabby',
    name: 'Rabby',
    rdns: ['io.rabby'],
  },
]

function normalize(text) {
  return String(text ?? '').toLowerCase().replace(/\s+/g, '')
}

function matchConnector(wallet, connectors) {
  return connectors.find((c) => {
    const id = normalize(c.id)
    const name = normalize(c.name)
    const rdns = normalize(c.rdns ?? c.info?.rdns ?? '')
    if (wallet.rdns.some((r) => id === normalize(r) || rdns === normalize(r) || id.endsWith(normalize(r)))) return true
    if (name.includes(normalize(wallet.name)) || normalize(wallet.name).includes(name)) return true
    return false
  })
}

function WalletMark({ id }) {
  const map = {
    metamask: { bg: '#f6851b', letter: 'M' },
    trust: { bg: '#3375bb', letter: 'T' },
    coinbase: { bg: '#0052ff', letter: 'C' },
    okx: { bg: '#111', letter: 'O' },
    rabby: { bg: '#8697ff', letter: 'R' },
    walletconnect: { bg: '#3b99fc', letter: 'W' },
  }
  const m = map[id] ?? { bg: '#2a2a38', letter: '?' }
  return (
    <span className="wallet-mark" style={{ background: m.bg }} aria-hidden="true">
      {m.letter}
    </span>
  )
}

export default function WalletSheet({ open, onClose }) {
  const connectors = useConnectors()
  const { connect, isPending, error, variables } = useConnect()
  const mobile = isMobileBrowser()
  const injected = hasInjectedProvider()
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
    connect(
      { connector },
      { onSuccess: () => onClose() },
    )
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
            const canDeepLink = Boolean(wallet.deepLink) && (mobile || !injected)
            const subtitle = detected
              ? 'Detectada en este navegador'
              : canDeepLink
                ? 'Abrir en la aplicación'
                : 'No detectada en este navegador'
            return (
              <li key={wallet.id}>
                <button
                  type="button"
                  className="sheet-item"
                  disabled={isPending || (!detected && !canDeepLink)}
                  onClick={() => {
                    if (detected) connectWith(wallet.connector)
                    else if (canDeepLink) window.open(wallet.deepLink(url), '_blank', 'noopener,noreferrer')
                  }}
                >
                  {wallet.icon ? (
                    <img src={wallet.icon} alt="" className="chain-icon" />
                  ) : (
                    <WalletMark id={wallet.id} />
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
              <WalletMark id="walletconnect" />
              <span className="sheet-item-text">
                <span className="sheet-item-label">WalletConnect {WALLETCONNECT_PROJECT_ID ? '' : '(próximamente)'}</span>
                <span className="sheet-item-sub">
                  {WALLETCONNECT_PROJECT_ID ? 'Conectar con código QR' : 'Aún no está habilitado en FoxySwap'}
                </span>
              </span>
            </button>
          </li>
        </ul>

        {!injected && (
          <div className="wallet-empty">
            <p className="muted">¿Estás en el navegador del teléfono? Abre FoxySwap dentro de tu billetera:</p>
            <a className="btn btn-primary btn-block" href={metamaskDeepLink(url)} target="_blank" rel="noopener noreferrer">
              Abrir en MetaMask
            </a>
            <a className="btn btn-secondary btn-block" href={trustDeepLink(url)} target="_blank" rel="noopener noreferrer">
              Abrir en Trust Wallet
            </a>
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
