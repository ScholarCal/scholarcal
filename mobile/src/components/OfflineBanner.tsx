import { WifiOff } from 'lucide-react'

export function OfflineBanner({ savedAt }: { savedAt?: string | null }) {
  return (
    <div className="offline-banner" role="status">
      <WifiOff size={15} /> Offline · showing cached data{savedAt ? ` from ${new Date(savedAt).toLocaleString()}` : ''}. Changes are disabled.
    </div>
  )
}
