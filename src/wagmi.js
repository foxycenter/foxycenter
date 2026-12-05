import { createConfig, http, injected } from 'wagmi'
import { walletConnect } from 'wagmi/connectors'
import { getEvmViemChains } from './lib/chains.js'
import { getRequestProvider } from './lib/injected.js'
import { installConnectionGate } from './lib/connectGate.js'
import { REOWN_PROJECT_ID } from './lib/walletconnect.js'

const chains = getEvmViemChains()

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
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://foxycenter.org'
  connectors.push(
    walletConnect({
      projectId: WALLETCONNECT_PROJECT_ID,
      // Sin el modal de Reown: FoxySwap usa su propia lista de billeteras,
      // abre la app con el enlace WC (móvil) o muestra su propio QR (escritorio).
      showQrModal: false,
      // Evita que wagmi borre una sesión WalletConnect ya aprobada al volver a
      // la página (móvil) si la lista de cadenas "solicitadas" no coincide.
      isNewChainsStale: false,
      metadata: {
        name: 'FoxySwap',
        description: 'Swap privado entre cadenas',
        url: origin,
        icons: [`${origin}/brand/foxy-head-180.png`],
        // Ayuda a que la billetera sepa a dónde volver (no siempre lo respeta en Android).
        redirect: {
          native: 'https://foxycenter.org',
          universal: 'https://foxycenter.org',
        },
      },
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
