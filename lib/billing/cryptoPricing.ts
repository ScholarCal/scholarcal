/**
 * Multi-chain crypto pricing configuration.
 * Supports SOL, USDC, ETH, BTC payments with live price fetching.
 */

export type CryptoToken = 'SOL' | 'USDC' | 'ETH' | 'BTC' | 'USDT'
export type Chain = 'solana' | 'ethereum' | 'bitcoin'

export type PlanPricing = {
  /** Base price in USD — crypto amounts derived from this */
  usd: number
}

/** Plan prices in USD. Crypto equivalents computed at payment time. */
export const PLAN_PRICES_USD: Record<string, PlanPricing> = {
  pro_monthly: { usd: 5 },
  pro_annual: { usd: 50 },
  max_monthly: { usd: 15 },
  max_annual: { usd: 150 },
}

/** Merchant wallet addresses from env. */
export const WALLETS = {
  solana: process.env.SOLANA_MERCHANT_WALLET ?? '',
  ethereum: process.env.ETH_MERCHANT_WALLET ?? '',
  bitcoin: process.env.BTC_MERCHANT_WALLET ?? '',
}

/** Token → chain mapping. */
export const TOKEN_CHAIN: Record<CryptoToken, Chain> = {
  SOL: 'solana',
  USDC: 'solana',
  USDT: 'ethereum',
  ETH: 'ethereum',
  BTC: 'bitcoin',
}

/** Solana mainnet USDC mint address. */
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

/** RPC endpoints. */
export const RPC_URLS = {
  solana: process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com',
  ethereum: process.env.ETH_RPC_URL ?? '',
}

/** Payment expiry window in minutes. */
export const PAYMENT_EXPIRY_MINUTES = 30

/**
 * Fetch live crypto prices from CoinGecko (free, no API key needed).
 */
export async function fetchTokenPrices(): Promise<Record<string, number>> {
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum,bitcoin&vs_currencies=usd',
      { next: { revalidate: 60 } } as any,
    )
    if (!res.ok) throw new Error(`CoinGecko ${res.status}`)
    const data = await res.json()
    return {
      SOL: data.solana?.usd ?? 0,
      ETH: data.ethereum?.usd ?? 0,
      BTC: data.bitcoin?.usd ?? 0,
      USDC: 1,
      USDT: 1,
    }
  } catch {
    // Fallback prices if CoinGecko is down
    return { SOL: 150, ETH: 3500, BTC: 65000, USDC: 1, USDT: 1 }
  }
}

/**
 * Compute the amount of a token needed for a plan using live prices.
 */
export async function computePaymentAmount(
  planKey: string,
  token: CryptoToken,
): Promise<{ amount: number; usdPrice: number } | null> {
  const plan = PLAN_PRICES_USD[planKey]
  if (!plan) return null

  if (token === 'USDC' || token === 'USDT') {
    return { amount: plan.usd, usdPrice: 1 }
  }

  const prices = await fetchTokenPrices()
  const tokenPrice = prices[token]
  if (!tokenPrice || tokenPrice <= 0) return null

  const amount = Math.ceil((plan.usd / tokenPrice) * 1e8) / 1e8
  return { amount, usdPrice: tokenPrice }
}

/**
 * Get the merchant wallet for a given chain.
 */
export function getMerchantWallet(chain: Chain): string {
  return WALLETS[chain]
}

/**
 * Map plan_key to billing tier for DB update.
 */
export function planKeyToTier(planKey: string): string | null {
  if (planKey.startsWith('pro_')) return 'pro'
  if (planKey.startsWith('max_')) return 'max'
  return null
}

// Backward compat exports
export const MERCHANT_WALLET = WALLETS.solana
export const SOLANA_RPC_URL = RPC_URLS.solana

/** @deprecated Use computePaymentAmount instead */
export function getPlanPrice(planKey: string, token: CryptoToken): number | null {
  const plan = PLAN_PRICES_USD[planKey]
  if (!plan) return null
  if (token === 'USDC' || token === 'USDT') return plan.usd
  return null
}
