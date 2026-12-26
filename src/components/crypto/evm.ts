export type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> }

// WAL-003. An injected wallet chooses its own active network. Without one, MetaMask
// Connect offers a QR code on a computer or a deep link into the app on a phone.
export async function connectEvm(chain: `0x${string}`, rpcUrl: string) {
  const provider = (window as Window & { ethereum?: Eip1193 }).ethereum
  if (provider) {
    const [address] = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
    if (!address) throw Error('The wallet did not share an account.')
    const chainId = Number(await provider.request({ method: 'eth_chainId' }))
    return { provider, address, chainId, done: async (): Promise<void> => {} }
  }
  const { createEVMClient } = await import('@metamask/connect-evm')
  const client = await createEVMClient({
    dapp: { name: 'ScholarCal', url: location.origin },
    api: { supportedNetworks: { [chain]: rpcUrl } },
    analytics: { enabled: false },
  })
  const { accounts, chainId } = await client.connect({ chainIds: [chain] })
  if (!accounts?.[0]) throw Error('MetaMask did not share an account.')
  return {
    provider: client.getProvider() as Eip1193,
    address: accounts[0],
    chainId: Number(chainId ?? chain),
    done: () => client.disconnect().catch(() => undefined),
  }
}
