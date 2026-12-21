import type { Metadata } from 'next'

// The page is a client component, so its metadata lives here (SEO-004).
export const metadata: Metadata = {
  alternates: { canonical: '/download' },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
