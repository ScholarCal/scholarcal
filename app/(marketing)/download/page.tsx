'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { BrandLogo } from '@/components/brand/BrandLogo'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Apple,
  Shield,
  Zap,
  Terminal,
  Download,
  ArrowLeft,
  Copy,
  Check,
  Layers,
  Monitor,
  MousePointerClick,
  Puzzle,
  ExternalLink,
  CalendarDays,
  Bot,
  NotebookPen,
  BarChart3,
} from 'lucide-react'
import { InstallCommands } from '@/components/marketing/InstallCommands'
import { chromeExtensionListingUrl } from '@/lib/chromeExtension'
import { publicDownloadsCdnBase, resolveDownload, type DownloadTarget } from '@/lib/downloads/assetUrl'


const chromeExtensionUrl = chromeExtensionListingUrl(
  process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL,
)

export default function DownloadPage() {
  const [detectedOS, setDetectedOS] = useState<DownloadTarget>('mac-arm64')
  const [copied, setCopied] = useState(false)

  const curlCommand = 'curl -sSL https://scholarcal.com/install.sh | bash'

  // Safe client-side OS detection to avoid hydration mismatches
  useEffect(() => {
    const userAgent = window.navigator.userAgent.toLowerCase()
    
    if (userAgent.includes('mac')) {
      if (userAgent.includes('arm') || userAgent.includes('silicon')) {
        setDetectedOS('mac-arm64')
      } else {
        setDetectedOS('mac-x64')
      }
    } else if (userAgent.includes('windows')) {
      if (userAgent.includes('arm') || userAgent.includes('aarch64')) {
        setDetectedOS('windows-arm64')
      } else {
        setDetectedOS('windows-x64')
      }
    } else if (userAgent.includes('linux')) {
      if (userAgent.includes('arm') || userAgent.includes('aarch64')) {
        setDetectedOS('linux-arm64')
      } else {
        setDetectedOS('linux-x64')
      }
    }
  }, [])

  const handleCopy = () => {
    navigator.clipboard.writeText(curlCommand)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // Resolved against the CDN directly. Going through /downloads/* means a
  // resumed download re-requests a URL that answers 307 instead of 206, which
  // is what left a 178 MB partial unresumable in Safari.
  const primaryDownload = resolveDownload(detectedOS, publicDownloadsCdnBase())

  return (
    <div className="relative min-h-screen bg-black text-white overflow-hidden py-20 px-4 sm:px-6 lg:px-8 selection:bg-violet-500/30 selection:text-white">
      {/* Background radial gradients */}
      <div className="absolute inset-0 z-0 pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[60%] h-[60%] rounded-full bg-violet-950/20 blur-[130px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] rounded-full bg-indigo-950/20 blur-[130px]" />
        <div className="absolute top-[30%] left-[25%] w-[50%] h-[50%] rounded-full bg-purple-950/10 blur-[150px]" />
      </div>

      <div className="relative z-10 max-w-5xl mx-auto space-y-16">
        {/* Navigation back */}
        <div className="animate-fade-in">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white transition-all duration-300 group"
          >
            <ArrowLeft className="h-4 w-4 transform group-hover:-translate-x-1 transition-transform" />
            Back to home
          </Link>
        </div>

        {/* Hero Section with the shared ScholarCal mark */}
        <div className="text-center space-y-8 max-w-3xl mx-auto">
          <div className="relative inline-block">
            {/* Soft glowing backdrop behind logo */}
            <div className="absolute inset-0 scale-125 rounded-full bg-[#8B5CF6]/20 blur-2xl motion-safe:animate-pulse" />
            <div className="relative grid h-28 w-28 place-items-center rounded-[30px] border border-white/10 bg-white/[0.035] shadow-[0_24px_80px_rgba(79,140,255,0.18)] backdrop-blur">
              <BrandLogo variant="mark" size={88} priority />
            </div>
          </div>

          <div className="space-y-4">
            <h1 className="text-4xl sm:text-7xl font-black tracking-tight bg-clip-text text-transparent bg-gradient-to-b from-white via-zinc-100 to-zinc-500">
              ScholarCal for Desktop
            </h1>
            <p className="text-base sm:text-lg text-zinc-400 font-medium max-w-2xl mx-auto leading-relaxed">
              Your personal AI scheduling assistant, now running as a native desktop application. Enjoy unified calendar sync, global keyboard hotkeys, and automated notification badges.
            </p>
          </div>

          {/* Primary Call To Action based on detected OS */}
          <div className="pt-2 flex flex-col items-center gap-3">
            <a href={primaryDownload.href} download className="block w-full max-w-md">
              <Button className="w-full bg-white text-black hover:bg-zinc-200 transition-all font-bold gap-2 py-7 text-sm rounded-xl shadow-xl hover:scale-[1.01] duration-300">
                <Download className="h-4 w-4" />
                {primaryDownload.label}
              </Button>
            </a>
            <p className="text-zinc-500 text-[10px] uppercase tracking-wider font-semibold">
              Stable Build v1.0.0
            </p>
          </div>
        </div>

        {/* Browser extension */}
        <section id="browser-extension" className="scroll-mt-24" aria-labelledby="browser-extension-heading">
          <Card className="relative overflow-hidden border-violet-500/20 bg-gradient-to-br from-violet-950/50 via-zinc-950/80 to-indigo-950/40 p-6 shadow-2xl sm:p-9">
            <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-violet-500/10 blur-3xl" />
            <div className="relative grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center">
              <div>
                <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-violet-400/20 bg-violet-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-violet-200">
                  <Puzzle className="h-3.5 w-3.5" aria-hidden="true" />
                  Browser extension
                </div>
                <h2 id="browser-extension-heading" className="max-w-2xl text-2xl font-black tracking-tight text-white sm:text-4xl">
                  ScholarCal, right where you study
                </h2>
                <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-300 sm:text-base">
                  Open your calendar, notes, meeting recorder, AI assistant, and study tracker from any Chrome tab, with a dedicated calendar integration for Canvas.
                </p>

                <ul className="mt-6 grid gap-3 text-sm text-zinc-300 sm:grid-cols-2" aria-label="Extension features">
                  <li className="flex items-center gap-2.5">
                    <CalendarDays className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                    View calendars and create events
                  </li>
                  <li className="flex items-center gap-2.5">
                    <NotebookPen className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                    Capture notes and lecture transcripts
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Bot className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                    Ask the ScholarCal assistant
                  </li>
                  <li className="flex items-center gap-2.5">
                    <BarChart3 className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                    Track courses and study sessions
                  </li>
                </ul>
              </div>

              <div className="flex min-w-64 flex-col items-stretch gap-3 lg:items-end">
                <Button asChild className="h-12 rounded-xl bg-white px-6 font-bold text-black shadow-xl transition-transform hover:scale-[1.01] hover:bg-zinc-200">
                  <a
                    href={chromeExtensionUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Install the ScholarCal Chrome extension from the Chrome Web Store (opens in a new tab)"
                  >
                    <Puzzle className="h-4 w-4" aria-hidden="true" />
                    Install Chrome extension
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </Button>
                <p className="text-center text-[11px] font-semibold text-zinc-500 lg:text-right">
                  Official Chrome Web Store listing
                </p>
                <Button asChild variant="link" className="h-auto p-0 text-violet-300 hover:text-violet-200">
                  <Link href="/auth/signin">Use ScholarCal on the web</Link>
                </Button>
              </div>
            </div>
          </Card>
        </section>

        {/* Platform download grid — one column per OS with minimum requirements */}
        <div>
          <div className="flex items-baseline justify-between mb-6">
            <h2 className="text-xl font-bold tracking-tight">All platforms</h2>
            <span className="text-xs text-zinc-500 font-semibold">Version 1.0.0 · Released July 2026</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 items-stretch">
            {/* macOS */}
            <Card className="border-zinc-900 bg-zinc-950/40 backdrop-blur-xl flex flex-col p-6 rounded-2xl shadow-2xl">
              <div className="flex items-center gap-2 mb-5">
                <Apple className="h-5 w-5" />
                <h3 className="text-lg font-bold tracking-tight">macOS</h3>
              </div>
              <div className="space-y-3">
                <a href="/downloads/ScholarCal-1.0.0-universal.dmg" download className="block">
                  <Button className="w-full bg-white text-black hover:bg-zinc-200 font-semibold gap-2 py-6 rounded-xl">
                    <Download className="h-4 w-4" /> Download for Apple Silicon
                  </Button>
                </a>
                <a href="/downloads/ScholarCal-1.0.0-universal.dmg" download className="block">
                  <Button variant="outline" className="w-full border-zinc-800 hover:bg-zinc-800 font-semibold gap-2 py-6 rounded-xl">
                    <Download className="h-4 w-4" /> Download for Intel
                  </Button>
                </a>
              </div>
              <div className="mt-auto pt-6">
                <p className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">Minimum Requirements</p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  macOS versions with Apple security update support (typically the current and two previous releases). Minimum version 12 (Monterey). X86 (32-bit) is not supported.
                </p>
              </div>
            </Card>

            {/* Windows */}
            <Card className="border-zinc-900 bg-zinc-950/40 backdrop-blur-xl flex flex-col p-6 rounded-2xl shadow-2xl">
              <div className="flex items-center gap-2 mb-5">
                <Monitor className="h-5 w-5" />
                <h3 className="text-lg font-bold tracking-tight">Windows</h3>
              </div>
              <div className="space-y-3">
                <a href="/downloads/ScholarCal-Setup-1.0.0-x64.exe" download className="block">
                  <Button className="w-full bg-white text-black hover:bg-zinc-200 font-semibold gap-2 py-6 rounded-xl">
                    <Download className="h-4 w-4" /> Download for x64
                  </Button>
                </a>
                <a href="/downloads/ScholarCal-Setup-1.0.0-arm64.exe" download className="block">
                  <Button variant="outline" className="w-full border-zinc-800 hover:bg-zinc-800 font-semibold gap-2 py-6 rounded-xl">
                    <Download className="h-4 w-4" /> Download for ARM64
                  </Button>
                </a>
              </div>
              <div className="mt-auto pt-6">
                <p className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">Minimum Requirements</p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  Windows 10 (64-bit) or later.
                </p>
              </div>
            </Card>

            {/* Linux */}
            <Card className="border-zinc-900 bg-zinc-950/40 backdrop-blur-xl flex flex-col p-6 rounded-2xl shadow-2xl">
              <div className="flex items-center gap-2 mb-5">
                <Layers className="h-5 w-5" />
                <h3 className="text-lg font-bold tracking-tight">Linux</h3>
              </div>
              <div className="space-y-3">
                <a href="/downloads/ScholarCal-1.0.0-amd64.deb" download className="block">
                  <Button className="w-full bg-white text-black hover:bg-zinc-200 font-semibold gap-2 py-6 rounded-xl">
                    <Download className="h-4 w-4" /> Download for x64
                  </Button>
                </a>
                <a href="/downloads/ScholarCal-1.0.0-arm64.deb" download className="block">
                  <Button variant="outline" className="w-full border-zinc-800 hover:bg-zinc-800 font-semibold gap-2 py-6 rounded-xl">
                    <Download className="h-4 w-4" /> Download for ARM64
                  </Button>
                </a>
                <div className="flex gap-2 pt-1">
                  <a href="/downloads/ScholarCal-1.0.0-x86_64.AppImage" download className="flex-1">
                    <Button variant="ghost" size="sm" className="w-full text-xs text-zinc-400 hover:text-white hover:bg-zinc-800">AppImage x64</Button>
                  </a>
                  <a href="/downloads/ScholarCal-1.0.0-arm64.AppImage" download className="flex-1">
                    <Button variant="ghost" size="sm" className="w-full text-xs text-zinc-400 hover:text-white hover:bg-zinc-800">AppImage ARM64</Button>
                  </a>
                </div>
              </div>
              <div className="mt-auto pt-6">
                <p className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">Minimum Requirements</p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  glibc ≥ 2.28, glibcxx ≥ 3.4.25 (e.g. Ubuntu 20, Debian 10, Fedora 36, RHEL 8).
                </p>
              </div>
            </Card>
          </div>

          {/* Command-line install */}
          <Card className="border-zinc-900 bg-zinc-950/40 backdrop-blur-xl p-6 rounded-2xl shadow-2xl mt-6">
            <div className="flex items-center gap-2 mb-4">
              <Terminal className="h-4 w-4 text-violet-400" />
              <h3 className="text-sm font-bold tracking-tight">Command line (macOS / Linux)</h3>
            </div>
            <div className="relative rounded-xl border border-zinc-800 bg-zinc-950 p-4 font-mono text-xs text-zinc-300 flex items-center justify-between gap-4 select-all shadow-inner">
              <span className="truncate pr-8 text-violet-300 font-semibold">{curlCommand}</span>
              <Button
                size="icon"
                variant="ghost"
                onClick={handleCopy}
                className="h-8 w-8 rounded-lg border border-zinc-800 hover:bg-zinc-900 absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                title="Copy installer command"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
            <div className="flex gap-2 items-center text-[10px] text-zinc-500 font-semibold mt-3">
              <Shield className="h-3.5 w-3.5 text-emerald-500/70" />
              <span>The installer detects your OS and verifies the SHA-256 checksum.</span>
            </div>
          </Card>
        </div>

        {/* npx and API commands (SEO-009) */}
        <section id="developers" className="dark scroll-mt-24" aria-labelledby="developers-heading">
          <h2 id="developers-heading" className="mb-6 text-xl font-bold tracking-tight">For developers and agents</h2>
          <Card className="rounded-2xl border-zinc-900 bg-zinc-950/40 p-6 shadow-2xl">
            <InstallCommands />
          </Card>
        </section>

        {/* Feature Grid with User-Centric Benefits */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-8">
          {/* Feature 1 */}
          <Card className="p-6 rounded-2xl border-zinc-900 bg-zinc-950/20 space-y-3 hover:border-zinc-800 transition-all duration-300 hover:scale-[1.01]">
            <div className="h-10 w-10 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center text-violet-400">
              <Zap className="h-5 w-5" />
            </div>
            <h4 className="text-lg font-bold tracking-tight">Instant Keyboard Shortcuts</h4>
            <p className="text-zinc-400 text-sm leading-relaxed">
              Open your chat assistant or add events instantly using custom hotkeys across your entire OS desktop space.
            </p>
          </Card>

          {/* Feature 2 */}
          <Card className="p-6 rounded-2xl border-zinc-900 bg-zinc-950/20 space-y-3 hover:border-zinc-800 transition-all duration-300 hover:scale-[1.01]">
            <div className="h-10 w-10 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center text-violet-400">
              <MousePointerClick className="h-5 w-5" />
            </div>
            <h4 className="text-lg font-bold tracking-tight">Dock & Menu Notifications</h4>
            <p className="text-zinc-400 text-sm leading-relaxed">
              Keep track of pending confirmation requests directly via the dock badge counter and instant push notification prompts.
            </p>
          </Card>

          {/* Feature 3 */}
          <Card className="p-6 rounded-2xl border-zinc-900 bg-zinc-950/20 space-y-3 hover:border-zinc-800 transition-all duration-300 hover:scale-[1.01]">
            <div className="h-10 w-10 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center text-violet-400">
              <Shield className="h-5 w-5" />
            </div>
            <h4 className="text-lg font-bold tracking-tight">Offline Calendar Access</h4>
            <p className="text-zinc-400 text-sm leading-relaxed">
              Access your aggregated study plans and calendar views even when you are working on the go without network connection.
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}
