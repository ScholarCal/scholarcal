'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Menu } from 'lucide-react'
import { BrandLogo } from '@/components/brand/BrandLogo'
import { Button } from '@/components/ui/button'
import { ModeToggle } from '@/components/theme/mode-toggle'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useAuth } from '@/providers/AuthProvider'

const NAV_LINKS = [
  { label: 'World', href: '/world' },
  { label: 'Product', href: '/product' },
  { label: 'Agents', href: '/agents' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Enterprise', href: '/enterprise' },
  { label: 'Docs', href: '/docs' },
  { label: 'Help', href: '/help' },
  { label: 'Integrations', href: '/integrations' },
  { label: 'About', href: '/about' },
  { label: 'Download', href: '/download' },
]

export function MarketingHeader() {
  const { user, loading } = useAuth()
  const [open, setOpen] = useState(false)

  return (
    <header className="marketing-header sticky top-0 z-50 w-full border-b backdrop-blur-xl">
      <div className="container flex h-16 items-center px-4 md:px-6">
        <div className="flex items-center gap-8 md:gap-10">
          {/* Logo */}
          <Link href="/" className="group rounded-md pr-2 outline-none focus-visible:ring-2 focus-visible:ring-[#4F8CFF]">
            <BrandLogo
              size={38}
              priority
              className="text-lg"
              markClassName="transition-transform duration-300 group-hover:-rotate-3"
            />
          </Link>

          {/* Desktop nav */}
          <nav className="hidden xl:flex items-center gap-5 ml-1">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Right side */}
        <div className="ml-auto flex items-center gap-2">
          <ModeToggle />
          {!loading && (
            user ? (
              <Button asChild size="sm" className="marketing-primary-button">
                <Link href="/dashboard">Dashboard</Link>
              </Button>
            ) : (
              <Button asChild size="sm" variant="outline" className="marketing-secondary-button">
                <Link href="/auth/signin">Sign In</Link>
              </Button>
            )
          )}

          {/* Mobile menu */}
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild className="xl:hidden">
              <Button variant="ghost" size="icon">
                <Menu className="h-5 w-5" />
                <span className="sr-only">Toggle menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[260px]">
              <SheetTitle className="sr-only">Mobile menu</SheetTitle>
              <nav className="flex flex-col gap-4 mt-8">
                {NAV_LINKS.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setOpen(false)}
                    className="text-sm font-medium text-muted-foreground hover:text-foreground"
                  >
                    {link.label}
                  </Link>
                ))}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
