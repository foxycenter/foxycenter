import { createConfig, http, injected } from 'wagmi'
import { walletConnect } from 'wagmi/connectors'
import { getEvmViemChains } from './lib/chains.js'
import { getRequestProvider } from './lib/injected.js'
import { installConnectionGate } from './lib/connectGate.js'
import { installConnectionDiagnostics } from './lib/connDiagWiring.js'
import { guardWalletSession } from './lib/walletConnectResume.js'
import { isWalletConnectRedirectEnabled } from './lib/wcRedirectMode.js'
import { REOWN_PROJECT_ID, walletConnectMetadata, walletConnectOrigin } from './lib/walletconnect.js'

// Visita nueva = sin billetera. Antes de crear la configuración de wagmi se
// borra cualquier conexión/sesión guardada, salvo que esta misma pestaña haya
// iniciado un emparejamiento hace menos de 5 minutos (regreso desde Trust).
guardWalletSession()

const chains = getEvmViemChains()
const wcRedirect = isWalletConnectRedirectEnabled()

export const WALLETCONNECT_PROJECT_ID = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || REOWN_PROJECT_ID

// Incluye window.trustwallet, no solo window.ethereum (Trust a veces no
// asigna ethereum a tiempo o lo deja en trustwallet).
const connectors = [
  injected({
    shimDisconnect: true,
    unstable_shimAsyncInject: 3000,
    target() {
      return {
        id: 'injected',
        name: 'Billetera inyectada',
        provider() {
          return getRequestProvider()
        },
      }
    },
  }),
]

if (WALLETCONNECT_PROJECT_ID) {
  const origin = walletConnectOrigin()
  connectors.push(
    walletConnect({
      projectId: WALLETCONNECT_PROJECT_ID,
      // Sin el modal de Reown: FoxySwap usa su propia lista de billeteras,
      // abre la app con el enlace WC (móvil) o muestra su propio QR (escritorio).
      showQrModal: false,
      // Evita que wagmi borre una sesión WalletConnect ya aprobada al volver a
      // la página (móvil) si la lista de cadenas "solicitadas" no coincide.
      isNewChainsStale: false,
      // url y redirect (native + universal) son el origen de ESTA página, no
      // siempre foxycenter.org: si no, Trust devuelve a producción.
      metadata: walletConnectMetadata(origin, { redirect: wcRedirect }),
    }),
  )
}

export const wagmiConfig = createConfig({
  chains,
  connectors,
  multiInjectedProviderDiscovery: true,
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])),
})

// Sin clic no hay conexión: revierte la conexión automática que hace el conector
// inyectado (MetaMask) al cargar si el sitio ya tenía permiso.
installConnectionGate(wagmiConfig)

// Registro de diagnóstico (solo lectura, solo local; se ve con ?diag=1).
installConnectionDiagnostics(wagmiConfig, { redirect: wcRedirect ? 'on' : 'off' })
