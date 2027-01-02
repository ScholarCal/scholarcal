import { FormWatchProvider } from '@/components/FormTrap'
import { trapConfig } from '@/lib/honeyTraps/server'
import { HomeAppearance } from '@/components/marketing/HomeAppearance'
import { MarketingHeader } from '@/components/marketing/MarketingHeader'
import { MarketingFooter } from '@/components/marketing/MarketingFooter'
import { ParticleCircuitBackground } from '@/components/marketing/ParticleCircuitBackground'
import { MarketingChatWidget } from '@/components/marketing/MarketingChatWidget'

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <FormWatchProvider enabled={!!trapConfig()}>
      <HomeAppearance>
        {/* Neural mesh — full page background */}
        <div className="marketing-bg-layer fixed inset-0 -z-10">
          <ParticleCircuitBackground />
          {/* Vertical fade: transparent in middle, fades to page bg at top and bottom */}
          <div className="marketing-page-vignette pointer-events-none absolute inset-0" />
        </div>
        <MarketingHeader />
        <main className="flex-1">{children}</main>
        <MarketingFooter />
        <MarketingChatWidget />
      </HomeAppearance>
    </FormWatchProvider>
  )
}
