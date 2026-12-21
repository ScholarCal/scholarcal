import { WalletAuth } from '@/components/crypto/WalletAuth'

export default function DesktopWallet() {
  return (
    <main className="mx-auto max-w-md p-8 space-y-5">
      <h1 className="text-xl font-semibold">ScholarCal desktop</h1>
      <p>
        Continue only if you just requested this in your desktop app. Check the account and action in your
        wallet before signing.
      </p>
      <WalletAuth handoff />
    </main>
  )
}
