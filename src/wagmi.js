import { createConfig, http, injected } from 'wagmi'
import { getEvmViemChains } from './lib/chains.js'

const chains = getEvmViemChains()

// Solo billeteras inyectadas (EIP-6963 + window.ethereum).
// WalletConnect se podrá agregar más adelante con VITE_WALLETCONNECT_PROJECT_ID.
const connectors = [injected({ shimDisconnect: true })]

export const wagmiConfig = createConfig({
  chains,
  connectors,
  multiInjectedProviderDiscovery: true,
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])),
})

export const WALLETCONNECT_PROJECT_ID = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || ''
