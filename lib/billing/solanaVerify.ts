/**
 * Multi-chain on-chain payment verification.
 */

import { RPC_URLS } from './cryptoPricing'
import type { Chain } from './cryptoPricing'

export type VerifyResult =
  | { verified: true; txSignature: string }
  | { verified: false; reason: string }

/**
 * Verify a payment on the appropriate chain.
 */
export async function verifyPayment(
  chain: Chain,
  _reference: string,
  expectedRecipient: string,
  expectedAmount: number,
  _expectedToken: string,
  txSignature: string,
): Promise<VerifyResult> {
  if (!txSignature) return { verified: false, reason: 'Transaction signature is required' }

  switch (chain) {
    case 'solana':
      return verifySolanaTransfer(txSignature, expectedRecipient)
    case 'ethereum':
      return verifyEthereumTransfer(txSignature, expectedRecipient)
    case 'bitcoin':
      return verifyBitcoinTransfer(txSignature, expectedRecipient, expectedAmount)
    default:
      return { verified: false, reason: `Unsupported chain: ${chain}` }
  }
}

async function verifySolanaTransfer(
  txSignature: string,
  expectedRecipient: string,
): Promise<VerifyResult> {
  try {
    const rpcUrl = RPC_URLS.solana
    if (!rpcUrl) return { verified: false, reason: 'Solana RPC not configured' }

    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransaction',
        params: [txSignature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }],
      }),
    })

    const result = await response.json()
    const tx = result?.result

    if (!tx) return { verified: false, reason: 'Transaction not found' }
    if (tx.meta?.err) return { verified: false, reason: 'Transaction failed on-chain' }

    // Check that the transaction involves a transfer to the expected recipient
    const accountKeys: string[] = (tx.transaction?.message?.accountKeys ?? []).map(
      (k: { pubkey?: string } | string) => (typeof k === 'string' ? k : k.pubkey ?? ''),
    )
    const recipientFound = accountKeys.some(
      (key: string) => key.toLowerCase() === expectedRecipient.toLowerCase(),
    )

    if (!recipientFound) {
      return { verified: false, reason: 'Recipient not found in transaction accounts' }
    }

    return { verified: true, txSignature }
  } catch (err) {
    return { verified: false, reason: err instanceof Error ? err.message : 'Solana verification failed' }
  }
}

async function verifyEthereumTransfer(
  txHash: string,
  expectedRecipient: string,
): Promise<VerifyResult> {
  try {
    const rpcUrl = RPC_URLS.ethereum
    if (!rpcUrl) return { verified: false, reason: 'Ethereum RPC not configured (set ETH_RPC_URL)' }

    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getTransactionReceipt',
        params: [txHash],
      }),
    })

    const result = await response.json()
    const receipt = result?.result

    if (!receipt) return { verified: false, reason: 'Transaction receipt not found' }
    if (receipt.status !== '0x1') return { verified: false, reason: 'Transaction reverted' }
    if (receipt.to?.toLowerCase() !== expectedRecipient.toLowerCase()) {
      return { verified: false, reason: 'Recipient mismatch' }
    }

    return { verified: true, txSignature: txHash }
  } catch (err) {
    return { verified: false, reason: err instanceof Error ? err.message : 'Ethereum verification failed' }
  }
}

async function verifyBitcoinTransfer(
  txHash: string,
  expectedRecipient: string,
  expectedAmount: number,
): Promise<VerifyResult> {
  try {
    const response = await fetch(`https://mempool.space/api/tx/${txHash}`)
    if (!response.ok) return { verified: false, reason: `Transaction not found (${response.status})` }

    const tx = await response.json()
    if (!tx.status?.confirmed) return { verified: false, reason: 'Transaction not yet confirmed' }

    const expectedSats = Math.round(expectedAmount * 1e8)
    const matchingOutput = tx.vout?.find(
      (out: { scriptpubkey_address?: string; value?: number }) =>
        out.scriptpubkey_address === expectedRecipient &&
        out.value &&
        out.value >= expectedSats * 0.99,
    )

    if (!matchingOutput) return { verified: false, reason: 'No matching output to recipient' }
    return { verified: true, txSignature: txHash }
  } catch (err) {
    return { verified: false, reason: err instanceof Error ? err.message : 'Bitcoin verification failed' }
  }
}

// Backward compat
export { verifySolanaTransfer as verifyTransfer }
