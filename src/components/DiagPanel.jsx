import { useEffect, useState } from 'react'
import { DIAG_KEY, clearDiag, formatDiagEntry, formatDiagLog, onDiagChange, readDiag, tabId } from '../lib/connDiag.js'
import { copyText } from '../lib/browsers.js'

// Panel de diagnóstico de conexión: SOLO con ?diag=1 en la URL.
export default function DiagPanel() {
  const [list, setList] = useState(() => readDiag())
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(true)

  useEffect(() => onDiagChange((l) => setList([...l])), [])
  // Otras pestañas escriben en el mismo registro (Trust puede abrir una nueva).
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === DIAG_KEY || e.key === null) setList(readDiag())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  async function copy() {
    const ok = await copyText(`FoxySwap diag ${new Date().toISOString()} pestaña=${tabId()}\n${navigator.userAgent}\n${formatDiagLog(list)}`)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div className="diag-panel" role="region" aria-label="Diagnóstico de conexión">
      <div className="diag-head">
        <strong>Diagnóstico ({list.length}) · pestaña {tabId()}</strong>
        <button type="button" className="btn btn-secondary diag-btn" onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button>
        <button type="button" className="btn btn-secondary diag-btn" onClick={() => clearDiag()}>Borrar</button>
        <button type="button" className="btn btn-secondary diag-btn" onClick={() => setOpen((o) => !o)}>{open ? '▾' : '▸'}</button>
      </div>
      {open && (
        <ol className="diag-list">
          {list.slice().reverse().map((e, i) => (
            <li key={`${e.t}-${i}`}>{formatDiagEntry(e)}</li>
          ))}
        </ol>
      )}
    </div>
  )
}
