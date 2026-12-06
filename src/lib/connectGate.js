// Ninguna billetera se conecta sola al cargar o recargar la página.
//
// Problema (MetaMask de escritorio, EIP-6963): al cargar, el conector `injected`
// de wagmi escucha el evento `connect` del provider y llama a `eth_accounts`.
// Si el sitio ya tenía permiso, wagmi pasa de 'disconnected' a 'connected' sin
// ningún clic (y sin pasar por 'connecting'). Lo mismo ocurre con
// `accountsChanged` cuando otra parte de la página pide cuentas.
//
// La compuerta revierte ese salto, salvo que el usuario haya pedido conectar en
// esta carga de la página (clic en una billetera) o que se esté retomando un
// emparejamiento WalletConnect reciente (regreso desde Trust en Android).
// Las acciones connect()/reconnect() de wagmi pasan por 'connecting' o
// 'reconnecting', así que nunca se bloquean.

let allowed = false

export function allowWalletConnection() {
  allowed = true
}

export function blockWalletConnection() {
  allowed = false
}

export function isWalletConnectionAllowed() {
  return allowed
}

// ¿Hay que revertir este cambio de estado de wagmi?
// - Salto 'disconnected' → 'connected' sin que nadie lo pidiera (evento del provider).
// - 'connected' sin ninguna cuenta (el botón quedaría vacío).
export function shouldBlockConnection(prevStatus, nextStatus, isAllowed, hasAccounts = true) {
  if (nextStatus === 'connected' && !hasAccounts) return true
  if (isAllowed) return false
  return prevStatus === 'disconnected' && nextStatus === 'connected'
}

function currentHasAccounts(state) {
  const connection = state?.current ? state.connections?.get?.(state.current) : null
  return Array.isArray(connection?.accounts) && connection.accounts.length > 0
}

import { logDiag } from './connDiag.js'

function revert(config, state, why = '') {
  const connection = state.current ? state.connections?.get?.(state.current) : null
  logDiag('disconnect', { by: 'gate', why, connector: connection?.connector?.id ?? '' })
  const emitter = connection?.connector?.emitter
  if (emitter && typeof emitter.emit === 'function') {
    // Igual que una desconexión de wagmi: limpia la conexión y deja el conector
    // listo para un connect() normal cuando el usuario haga clic.
    emitter.emit('disconnect')
  }
  if (config.state?.status !== 'disconnected') {
    config.setState((x) => ({ ...x, connections: new Map(), current: null, status: 'disconnected' }))
  }
}

export function installConnectionGate(config) {
  if (!config?.subscribe) return () => {}
  return config.subscribe(
    (state) => `${state.status}|${currentHasAccounts(state) ? 1 : 0}`,
    (key, prevKey) => {
      const [status, accounts] = key.split('|')
      const [prevStatus] = String(prevKey || '').split('|')
      if (status === 'connecting' || status === 'reconnecting') {
        // Solo connect()/reconnect() llegan aquí: el usuario o la reanudación lo pidieron.
        allowed = true
        return
      }
      if (shouldBlockConnection(prevStatus, status, allowed, accounts === '1')) revert(config, config.state, accounts === '1' ? 'unrequested' : 'no-accounts')
    },
  )
}
