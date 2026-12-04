import { createConfig, http, injected } from 'wagmi'
import { getEvmViemChains } from './lib/chains.js'
import { getRequestProvider } from './lib/injected.js'

const chains = getEvmViemChains()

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

export const wagmiConfig = createConfig({
  chains,
  connectors,
  multiInjectedProviderDiscovery: true,
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])),
})

export const WALLETCONNECT_PROJECT_ID = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || ''
