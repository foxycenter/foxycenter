// Aviso discreto: hay una versión nueva y ahora hay una operación en curso.
export default function UpdateBanner({ deferred, onApply }) {
  return (
    <button type="button" className="update-banner" role="status" onClick={onApply}>
      {deferred
        ? 'Se actualizará al terminar la operación'
        : 'Hay una versión nueva de FoxySwap. Toca para actualizar'}
    </button>
  )
}
