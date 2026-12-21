interface LegalPageLayoutProps {
  title: string
  lastUpdated: string
  children: React.ReactNode
}

/**
 * Typography for the legal pages, written out rather than left to `prose`.
 *
 * These pages were styled with Tailwind's `prose` classes, but
 * `@tailwindcss/typography` is not a dependency of this project — so the classes
 * matched nothing and every page rendered as one undifferentiated wall of text:
 * headings at body size, list markers gone, blockquotes flush with the margin.
 *
 * That is a real cost on /sms, /privacy and /terms specifically. All three are
 * submitted to carriers as the Call-to-Action evidence for A2P registration, and
 * a reviewer who cannot see at a glance where "How to opt in" begins is a
 * reviewer who reads the opening lines and stops — which is how the campaign was
 * rejected twice.
 *
 * Stated explicitly instead of adding the plugin: it is a handful of rules for
 * three pages, and it cannot silently stop applying again.
 */
const PROSE = [
  'mt-8 max-w-none text-base leading-relaxed',
  '[&>h2]:mt-10 [&>h2]:mb-3 [&>h2]:text-xl [&>h2]:font-semibold [&>h2]:tracking-tight',
  '[&>h3]:mt-8 [&>h3]:mb-2 [&>h3]:text-lg [&>h3]:font-semibold',
  '[&>p]:my-4',
  '[&>ol]:my-4 [&>ol]:list-decimal [&>ol]:space-y-2 [&>ol]:pl-6',
  '[&>ul]:my-4 [&>ul]:list-disc [&>ul]:space-y-2 [&>ul]:pl-6',
  '[&_a]:underline [&_a]:underline-offset-2',
  '[&>blockquote]:my-4 [&>blockquote]:border-l-2 [&>blockquote]:pl-4 [&>blockquote]:italic',
  '[&>blockquote]:text-muted-foreground',
].join(' ')

export function LegalPageLayout({ title, lastUpdated, children }: LegalPageLayoutProps) {
  return (
    <div className="container max-w-3xl py-16">
      <h1 className="text-3xl font-bold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Last updated: {lastUpdated}
      </p>
      <div className={PROSE}>
        {children}
      </div>
    </div>
  )
}
