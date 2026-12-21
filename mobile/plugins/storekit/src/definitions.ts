import type { PluginListenerHandle } from '@capacitor/core'

export type StoreKitEnvironment = 'production' | 'sandbox' | 'xcode' | 'unknown'

export type StoreKitProduct = {
  id: string
  displayName: string
  description: string
  displayPrice: string
  price: string
  subscriptionPeriod?: {
    unit: 'day' | 'week' | 'month' | 'year' | 'unknown'
    value: number
  }
}

export type StoreKitSignedTransaction = {
  transactionId: string
  productId: string
  environment: StoreKitEnvironment
  signedTransaction: string
}

export type StoreKitPurchaseResult = {
  status: 'purchased' | 'pending' | 'cancelled'
  transaction?: StoreKitSignedTransaction
}

export interface ScholarCalStoreKitPlugin {
  getProducts(options: { productIds: string[] }): Promise<{ products: StoreKitProduct[] }>
  purchase(options: { productId: string; appAccountToken: string }): Promise<StoreKitPurchaseResult>
  currentEntitlements(options: { productIds: string[] }): Promise<{
    environment: StoreKitEnvironment
    transactions: StoreKitSignedTransaction[]
  }>
  restore(options: { productIds: string[] }): Promise<{
    environment: StoreKitEnvironment
    transactions: StoreKitSignedTransaction[]
  }>
  manageSubscriptions(): Promise<{ status: 'presented' | 'unsupported' }>
  finishTransaction(options: { transactionId: string }): Promise<{ finished: boolean }>
  addListener(
    eventName: 'transactionUpdate',
    listener: (transaction: StoreKitSignedTransaction) => void,
  ): Promise<PluginListenerHandle>
}
