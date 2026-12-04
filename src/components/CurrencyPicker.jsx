import { useEffect, useMemo, useRef, useState } from 'react'
import { NETWORK_CHIPS } from '../lib/chains.js'

function shortAddr(addr) {
  if (!addr) return ''
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`
}

// Selector de moneda a pantalla completa, al estilo de SilentSwap:
// buscador "Buscar moneda o red", fila horizontal de redes y lista de tokens
// con logo del token + insignia de red, símbolo y "Red · 0x…".
export default function CurrencyPicker({ open, items, networks = NETWORK_CHIPS, selectedKey, onSelect, onClose }) {
  const [query, setQuery] = useState('')
  const [network, setNetwork] = useState('all')
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setNetwork('all')
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((it) => {
      if (network !== 'all' && String(it.chainId) !== String(network)) return false
      if (!q) return true
      const hay = `${it.symbol} ${it.name ?? ''} ${it.networkName} ${it.address ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [items, query, network])

  if (!open) return null

  return (
    <div className="currency-screen" role="dialog" aria-modal="true" aria-label="Seleccionar moneda">
      <div className="currency-head">
        <h2>Seleccionar moneda</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
          ✕
        </button>
      </div>

      <div className="currency-search">
        <span className="search-ico" aria-hidden="true">⌕</span>
        <input
          ref={inputRef}
          type="search"
          placeholder="Buscar moneda o red"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          spellCheck="false"
        />
      </div>

      <div className="network-chips" role="tablist" aria-label="Redes">
        <button
          type="button"
          role="tab"
          aria-selected={network === 'all'}
          className={`chip ${network === 'all' ? 'is-active' : ''}`}
          onClick={() => setNetwork('all')}
        >
          Todas
        </button>
        {networks.map((n) => (
          <button
            key={n.id}
            type="button"
            role="tab"
            aria-selected={String(network) === String(n.id)}
            className={`chip ${String(network) === String(n.id) ? 'is-active' : ''}`}
            onClick={() => setNetwork(n.id)}
          >
            {n.icon && <img src={n.icon} alt="" className="chip-icon" loading="lazy" />}
            <span>{n.label}</span>
          </button>
        ))}
      </div>

      <ul className="currency-list">
        {filtered.map((it) => {
          const selected = it.key === selectedKey
          const addrText = `${it.networkName} · ${shortAddr(it.address)}`
          return (
            <li key={it.key}>
              <button
                type="button"
                className={`currency-row ${selected ? 'is-selected' : ''}`}
                onClick={() => {
                  onSelect(it)
                  onClose()
                }}
              >
                <span className="token-badge-wrap">
                  <img src={it.tokenIcon} alt="" className="token-icon" loading="lazy" />
                  {it.chainIcon && <img src={it.chainIcon} alt="" className="network-badge" loading="lazy" />}
                </span>
                <span className="currency-text">
                  <span className="currency-symbol">{it.symbol}</span>
                  <span className="currency-sub">{addrText}</span>
                </span>
                {selected && <span className="selected-tag">SELECCIONADO</span>}
              </button>
            </li>
          )
        })}
        {filtered.length === 0 && <li className="currency-empty">No hay monedas para esta búsqueda.</li>}
      </ul>
    </div>
  )
}
