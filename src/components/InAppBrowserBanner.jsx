import { useState } from 'react'
import { copyText, isAndroid, openInChromeHref } from '../lib/browsers.js'

export default function InAppBrowserBanner({ url, compact = false }) {
  const [copied, setCopied] = useState(false)
  const android = isAndroid()
  const chromeHref = openInChromeHref(url)

  async function copy() {
    const ok = await copyText(url)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  function openChrome() {
    window.location.href = chromeHref
  }

  return (
    <div className={`inapp-banner ${compact ? 'is-compact' : ''}`} role="status">
      <p className="inapp-banner-title">Abre esta página en Chrome</p>
      <p className="inapp-banner-text">
        Desde este visor no se puede abrir la billetera. Ábrela en Chrome para conectar Trust, MetaMask y las demás.
      </p>
      <div className="inapp-banner-actions">
        {android && (
          <button type="button" className="btn btn-wallet is-cta" onClick={openChrome}>
            Abrir en Chrome
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={copy}>
          {copied ? 'Enlace copiado' : 'Copiar enlace'}
        </button>
      </div>
    </div>
  )
}
