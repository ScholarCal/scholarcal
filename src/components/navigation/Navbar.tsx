'use client';

import Link from 'next/link';
import { useAuth } from '@/providers/AuthProvider';
import { BrandLogo } from '@/components/brand/BrandLogo';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useRouter } from 'next/navigation';
import { Menu } from 'lucide-react';
import { NavbarSlotTarget } from './NavbarSlot';

export default function Navbar({ onToggleSidebar }: { onToggleSidebar?: () => void }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  return (
    <nav className="hidden border-b lg:block">
      <div className="flex h-16 items-center gap-2 px-4">
        {onToggleSidebar && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full"
            onClick={onToggleSidebar}
            aria-label="Toggle navigation sidebar"
            title="Toggle sidebar"
          >
            <Menu className="h-5 w-5" />
          </Button>
        )}
        <Link href="/dashboard" className="shrink-0 rounded-md text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <BrandLogo size={32} />
        </Link>

        {/* Page controls (the dashboard's greeting, period, and view switcher) render here. */}
        <NavbarSlotTarget className="flex min-w-0 flex-1 items-center" />

        <div className="flex shrink-0 items-center space-x-3">
          {loading ? (
            <Skeleton className="h-9 w-20" />
          ) : !user ? (
            <Button variant="default" onClick={() => router.push('/auth/signin')}>
              Sign In
            </Button>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
