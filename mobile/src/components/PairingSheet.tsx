import { useCallback, useEffect, useState } from 'react'
import { Copy, Check, Loader2, QrCode, Share2, X } from 'lucide-react'
import QRCode from 'qrcode'
import { ModalSheet } from './ModalSheet'
import { generatePairingCode, pairingSharePayload, type PairingCode } from '../lib/pairingLink'

/**
 * A real, scannable QR code.
 *
 * This used to draw a pattern derived from the URL's hash — it looked like a
 * QR code and no camera on earth could read it, which is worse than showing
 * nothing: someone holds a phone up to it and concludes the app is broken.
 *
 * Rendering is async and can fail (a URL too long for the chosen error
 * correction, a canvas the browser will not give us), so failure falls back to
 * the link below it rather than leaving a blank square.
 */
function PairingQrCode({ url }: { url: string }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    setFailed(false)
    QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      // A dark module on a light field, whatever the app's theme: inverting it
      // defeats most camera scanners.
      color: { dark: '#0b1220', light: '#ffffff' },
    })
      .then((encoded) => { if (active) setDataUrl(encoded) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [url])

  if (failed) {
    return <p className="muted pairing-qr-fallback">Use the link below to connect.</p>
  }
  if (!dataUrl) {
    return <div className="pairing-qr-loading" aria-hidden="true"><Loader2 className="spin" /></div>
  }
  return <img className="pairing-qr" src={dataUrl} alt={`QR code linking to ${url}`} width={220} height={220} />
}

type PairingSheetProps = {
  userName?: string
  onClose: () => void
}

export function PairingSheet({ userName, onClose }: PairingSheetProps) {
  const [pairing, setPairing] = useState<PairingCode | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const generate = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const code = await generatePairingCode()
      setPairing(code)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not generate pairing code.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void generate() }, [generate])

  const handleCopy = async () => {
    if (!pairing) return
    try {
      await navigator.clipboard.writeText(pairing.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback: select-and-copy not available in WKWebView
    }
  }

  const handleShare = async () => {
    if (!pairing) return
    const payload = pairingSharePayload(pairing.code, userName)
    try {
      if (navigator.share) {
        await navigator.share(payload)
      } else {
        // Fallback to copy
        await handleCopy()
      }
    } catch {
      // User cancelled share sheet — not an error
    }
  }

  return (
    <ModalSheet onClose={onClose}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">CONNECT</p>
          <h2>Share Your Link</h2>
        </div>
        <button className="icon-button" aria-label="Close" onClick={onClose}><X /></button>
      </div>

      <div className="pairing-body">
        {loading ? (
          <div className="empty-state">
            <Loader2 className="spin" />
            <p>Generating your pairing code…</p>
          </div>
        ) : error ? (
          <div className="notice error">
            {error}
            <button type="button" className="link-button" onClick={() => void generate()}>
              Try again
            </button>
          </div>
        ) : pairing ? (
          <>
            <p className="pairing-description">
              Share this link or let someone scan the code to connect on ScholarCal — no
              contacts access needed.
            </p>

            <div className="pairing-qr-wrap">
              <PairingQrCode url={pairing.url} />
            </div>

            <div className="pairing-url-row">
              <input
                type="text"
                readOnly
                value={pairing.url}
                className="pairing-url-input"
                aria-label="Pairing link"
                onClick={(event) => (event.target as HTMLInputElement).select()}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={copied ? 'Copied!' : 'Copy link'}
                onClick={() => void handleCopy()}
              >
                {copied ? <Check /> : <Copy />}
              </button>
            </div>

            <div className="pairing-actions">
              <button type="button" className="button primary" onClick={() => void handleShare()}>
                <Share2 size={17} />
                Share
              </button>
            </div>

            <p className="pairing-expires">
              Expires {new Date(pairing.expiresAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
            </p>
          </>
        ) : null}

        <div className="pairing-footer">
          <QrCode size={16} />
          <p>
            If they don't have ScholarCal yet, the link will guide them to install it first.
          </p>
        </div>
      </div>
    </ModalSheet>
  )
}
