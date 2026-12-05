// Deja la billetera en la red de origen y devuelve un walletClient de ESA red.
//
// Fallo que corregía: el walletClient de useWalletClient() puede quedar creado
// con otra red (p. ej. Ethereum, la primera de la lista de wagmi) aunque la
// billetera ya esté en BNB Chain. viem compara esa red con la de la billetera
// y falla al instante («The current chain of the wallet (id: 56) does not
// match the target chain (id: 1 – Ethereum)»), sin mostrar nada en MetaMask.
//
// Se lee la red real de la billetera, se cambia si hace falta y se pide un
// cliente nuevo fijado a la red de origen. Nunca se usa Ethereum salvo que el
// origen sea Ethereum.
export class WalletChainError extends Error {
  constructor(code, targetChainId, message) {
    super(message)
    this.name = 'WalletChainError'
    this.code = code
    this.targetChainId = targetChainId
  }
}

// deps: { getWalletChainId(): Promise<number>, switchChain({chainId}): Promise, getClient({chainId}): Promise<WalletClient> }
export async function ensureWalletOnChain(targetChainId, deps) {
  const target = Number(targetChainId)
  let current = Number(await deps.getWalletChainId())
  if (current !== target) {
    try {
      await deps.switchChain({ chainId: target })
    } catch (err) {
      if (err?.code === 4001 || /reject|denied/i.test(String(err?.message ?? ''))) throw err
      throw new WalletChainError('switch-failed', target, `No se pudo cambiar a la red ${target}`)
    }
    current = Number(await deps.getWalletChainId())
    if (current !== target) {
      throw new WalletChainError('still-wrong-chain', target, `La billetera sigue en la red ${current}`)
    }
  }
  const client = await deps.getClient({ chainId: target })
  const clientChainId = client?.chain?.id
  if (clientChainId != null && Number(clientChainId) !== target) {
    throw new WalletChainError('client-wrong-chain', target, `Cliente en la red ${clientChainId}`)
  }
  return client
}
