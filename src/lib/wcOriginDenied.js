// El relay de WalletConnect (Reown) responde con código 3000
// «Unauthorized: origin not allowed» cuando el origen no está en la
// lista del proyecto. No es un fallo de red: recargar no lo arregla.

export const WC_ORIGIN_DENIED_MESSAGE =
  'Este sitio todavía no está autorizado para conectar con WalletConnect. Prueba desde foxycenter.org.'

export const WC_URI_NETWORK_MESSAGE =
  'No se pudo generar el enlace de WalletConnect. Revisa tu conexión a internet y toca «Reintentar».'

export const WC_QR_NETWORK_MESSAGE =
  'No se pudo generar el código de WalletConnect. Revisa tu conexión a internet y toca «Reintentar».'

export function isWalletConnectOriginDenied(value) {
  if (value == null) return false
  if (typeof value === 'string') {
    const text = value
    if (/origin not allowed/i.test(text)) return true
    try {
      if (isWalletConnectOriginDenied(JSON.parse(text))) return true
    } catch {
      // no era JSON
    }
    return false
  }
  if (typeof value !== 'object') return false
  const code = value.code ?? value.error?.code
  const msg = String(value.message ?? value.shortMessage ?? value.error?.message ?? '')
  if (code === 3000 && /origin not allowed|unauthorized/i.test(msg || 'unauthorized')) return true
  if (/origin not allowed/i.test(msg)) return true
  if (value.error && value.error !== value && isWalletConnectOriginDenied(value.error)) return true
  if (value.cause && isWalletConnectOriginDenied(value.cause)) return true
  if (value.data && value.data !== value && isWalletConnectOriginDenied(value.data)) return true
  return false
}

// Otra pestaña de FoxySwap (con una versión anterior) dejó la base de
// WalletConnect bloqueada: hasta cerrarla, ninguna pestaña puede preparar el enlace.
export const WC_STORAGE_BLOCKED_MESSAGE =
  'Otra pestaña de FoxySwap abierta está bloqueando la conexión. Cierra las demás pestañas de FoxySwap en Chrome (deja solo esta) y toca «Reintentar».'

export function walletConnectUriFailureMessage(reason, { qr } = {}) {
  if (reason === 'origin-denied') return WC_ORIGIN_DENIED_MESSAGE
  if (reason === 'storage-blocked') return WC_STORAGE_BLOCKED_MESSAGE
  return qr ? WC_QR_NETWORK_MESSAGE : WC_URI_NETWORK_MESSAGE
}

function relayerOf(provider) {
  return (
    provider?.signer?.client?.core?.relayer
    || provider?.client?.core?.relayer
    || provider?.core?.relayer
    || null
  )
}

// Observa el proveedor de WalletConnect (mensajes del socket y eventos del
// relayer) y avisa si el relay rechaza el origen. Devuelve una función para
// dejar de observar.
export function watchWalletConnectOriginDenied(provider, onDenied) {
  if (!provider || typeof onDenied !== 'function') return () => {}
  let stopped = false
  const unsubs = []
  const fire = (payload) => {
    if (stopped) return
    if (isWalletConnectOriginDenied(payload)) {
      stopped = true
      onDenied()
    }
  }

  const listen = (emitter, event) => {
    if (!emitter || typeof emitter.on !== 'function') return
    const handler = (payload) => fire(payload)
    emitter.on(event, handler)
    unsubs.push(() => {
      emitter.off?.(event, handler)
      emitter.removeListener?.(event, handler)
    })
  }

  const attached = new WeakSet()
  const attachSocket = (socket) => {
    if (!socket || typeof socket.addEventListener !== 'function') return
    if (attached.has(socket)) return
    attached.add(socket)
    const onMsg = (ev) => fire(ev?.data ?? ev)
    socket.addEventListener('message', onMsg)
    unsubs.push(() => socket.removeEventListener('message', onMsg))
  }

  const relayer = relayerOf(provider)
  listen(relayer, 'relayer_error')
  listen(relayer?.provider, 'payload')
  listen(relayer?.provider, 'error')
  listen(provider, 'error')

  const poll = setInterval(() => {
    attachSocket(relayer?.provider?.connection?.socket)
    attachSocket(provider?.connection?.socket)
  }, 200)
  attachSocket(relayer?.provider?.connection?.socket)
  attachSocket(provider?.connection?.socket)
  unsubs.push(() => clearInterval(poll))

  return () => {
    stopped = true
    for (const stop of unsubs) {
      try {
        stop()
      } catch {
        // ignorar
      }
    }
  }
}
