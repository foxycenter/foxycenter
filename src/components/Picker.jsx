import { useEffect, useMemo, useRef, useState } from 'react'

// Selector tipo "bottom sheet" pensado para móviles.
export default function Picker({ open, title, items, selectedKey, onSelect, onClose, searchable = true }) {
  const [query, setQuery] = useState('')
  const inputRef = useRef(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      const t = setTimeout(() => inputRef.current?.focus(), 50)
      return () => clearTimeout(t)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((it) => `${it.label} ${it.sub ?? ''}`.toLowerCase().includes(q))
  }, [items, query])

  if (!open) return null
  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>
        {searchable && items.length > 6 && (
          <input
            ref={inputRef}
            className="sheet-search"
            placeholder="Buscar…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            inputMode="search"
          />
        )}
        <ul className="sheet-list">
          {filtered.map((it) => (
            <li key={it.key}>
              <button
                type="button"
                className={`sheet-item ${it.key === selectedKey ? 'is-selected' : ''}`}
                onClick={() => {
                  onSelect(it.key)
                  onClose()
                }}
              >
                {it.icon ? (
                  <img src={it.icon} alt="" className="chain-icon" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                ) : (
                  <span className="chain-icon placeholder" />
                )}
                <span className="sheet-item-text">
                  <span className="sheet-item-label">{it.label}</span>
                  {it.sub && <span className="sheet-item-sub">{it.sub}</span>}
                </span>
                {it.key === selectedKey && <span className="check">✓</span>}
              </button>
            </li>
          ))}
          {filtered.length === 0 && <li className="sheet-empty">Sin resultados</li>}
        </ul>
      </div>
    </div>
  )
}
