'use client'

import { useEffect, useState } from 'react'
import { Bot, Loader2, Mic, MicOff, Radio, Send, Sparkles, Square, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { VOICE_MODE_DEFINITIONS } from '@/lib/voice/modes'

export type VoiceInteractionMode = 'transcribe' | 'conversation'
export type VoicePlaybackEngine = 'browser' | 'elevenlabs'

type VoiceAssistantDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  interactionMode: VoiceInteractionMode
  onInteractionModeChange: (mode: VoiceInteractionMode) => void
  playbackEnabled: boolean
  onPlaybackEnabledChange: (enabled: boolean) => void
  playbackEngine: VoicePlaybackEngine
  onPlaybackEngineChange: (engine: VoicePlaybackEngine) => void
  transcript: string
  interimTranscript: string
  statusMessage: string
  errorMessage: string | null
  lastAssistantMessage: string | null
  captureSupported: boolean
  recognitionSupported: boolean
  browserPlaybackSupported: boolean
  isListening: boolean
  isSpeaking: boolean
  isTranscribing: boolean
  isAssistantWorking: boolean
  inputBlocked: boolean
  onToggleListening: () => void
  onSendTranscript: () => void
  onStopPlayback: () => void
  onDismissError: () => void
  jarvisMode?: boolean
  onAutoResumeListening?: () => void
  onExitJarvisMode?: () => void
}

function VoiceOrb({
  isListening,
  isSpeaking,
  isAssistantWorking,
}: Pick<VoiceAssistantDialogProps, 'isListening' | 'isSpeaking' | 'isAssistantWorking'>) {
  const [bars, setBars] = useState<number[]>(() => Array.from({ length: 12 }, () => 18))

  const tone = isListening ? 'listening' : isSpeaking ? 'speaking' : isAssistantWorking ? 'thinking' : 'idle'
  const isActive = tone !== 'idle'

  useEffect(() => {
    if (!isActive) {
      setBars(Array.from({ length: 12 }, (_, index) => 14 + ((index + 1) % 3) * 6))
      return
    }

    const interval = window.setInterval(() => {
      setBars(Array.from({ length: 12 }, (_, index) => {
        const floor = tone === 'listening' ? 24 : tone === 'speaking' ? 18 : 12
        const ceiling = tone === 'listening' ? 84 : tone === 'speaking' ? 64 : 42
        const seededLift = index % 2 === 0 ? 6 : 0
        return floor + seededLift + Math.round(Math.random() * (ceiling - floor))
      }))
    }, 150)

    return () => window.clearInterval(interval)
  }, [isActive, tone])

  const glowClass = tone === 'listening'
    ? 'from-cyan-400/80 via-sky-400/60 to-indigo-500/70'
    : tone === 'speaking'
      ? 'from-emerald-300/80 via-cyan-300/60 to-sky-500/70'
      : tone === 'thinking'
        ? 'from-amber-300/75 via-fuchsia-300/50 to-sky-500/65'
        : 'from-fuchsia-300/55 via-sky-300/45 to-cyan-300/55'

  const ringClass = tone === 'listening'
    ? 'border-cyan-200/40'
    : tone === 'speaking'
      ? 'border-emerald-200/40'
      : tone === 'thinking'
        ? 'border-amber-200/35'
        : 'border-white/15'

  return (
    <div className="relative flex min-h-[18rem] items-center justify-center overflow-hidden rounded-[2rem] border border-white/10 bg-white/5 px-4 py-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(96,165,250,0.18),_transparent_48%),radial-gradient(circle_at_bottom,_rgba(192,132,252,0.18),_transparent_55%)]" />
      <div className={cn('absolute h-72 w-72 rounded-full bg-gradient-to-br blur-3xl transition-all duration-500', glowClass, isActive ? 'scale-100 opacity-100' : 'scale-90 opacity-70')} />
      <div className={cn('absolute h-60 w-60 rounded-full border transition-all duration-500', ringClass, isActive ? 'animate-pulse' : '')} />
      <div
        className={cn('absolute h-44 w-44 rounded-full border transition-opacity duration-500', ringClass, isActive ? 'opacity-100' : 'opacity-45')}
        style={{ animation: isActive ? 'pulse 2.8s ease-in-out infinite' : undefined }}
      />

      <div className="relative flex flex-col items-center gap-6">
        <div className={cn(
          'relative flex h-28 w-28 items-center justify-center rounded-full border border-white/15 bg-white/10 backdrop-blur-xl transition-all duration-500',
          tone === 'listening' && 'scale-105 shadow-[0_0_80px_rgba(34,211,238,0.35)]',
          tone === 'speaking' && 'scale-105 shadow-[0_0_80px_rgba(74,222,128,0.28)]',
          tone === 'thinking' && 'shadow-[0_0_80px_rgba(251,191,36,0.24)]',
        )}>
          <Bot className="h-10 w-10 text-white" />
          <div className="absolute inset-0 rounded-full bg-[conic-gradient(from_0deg,_rgba(255,255,255,0.18),_transparent_35%,_rgba(255,255,255,0.14),_transparent_75%,_rgba(255,255,255,0.16))]" />
        </div>

        <div className="flex h-24 items-end gap-2">
          {bars.map((height, index) => (
            <span
              key={index}
              className={cn(
                'w-2 rounded-full bg-gradient-to-t transition-all duration-150',
                tone === 'listening' ? 'from-cyan-500 via-sky-300 to-white' : tone === 'speaking' ? 'from-emerald-500 via-cyan-300 to-white' : 'from-fuchsia-500 via-sky-300 to-white/90',
              )}
              style={{ height }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export function VoiceAssistantDialog({
  open,
  onOpenChange,
  interactionMode,
  onInteractionModeChange,
  playbackEnabled,
  onPlaybackEnabledChange,
  playbackEngine,
  onPlaybackEngineChange,
  transcript,
  interimTranscript,
  statusMessage,
  errorMessage,
  lastAssistantMessage,
  captureSupported,
  recognitionSupported,
  browserPlaybackSupported,
  isListening,
  isSpeaking,
  isTranscribing,
  isAssistantWorking,
  inputBlocked,
  onToggleListening,
  onSendTranscript,
  onStopPlayback,
  onDismissError,
  jarvisMode,
  onAutoResumeListening,
  onExitJarvisMode,
}: VoiceAssistantDialogProps) {
  // Auto-start listening on mount in Jarvis mode
  useEffect(() => {
    if (open && jarvisMode && !isListening && captureSupported) {
      const timer = setTimeout(() => {
        onToggleListening?.()
      }, 300)
      return () => clearTimeout(timer)
    }
  }, [open, jarvisMode])

  const transcriptPreview = [transcript, interimTranscript].filter(Boolean).join(' ').trim()
  const canSendTranscript = interactionMode === 'transcribe' && transcript.trim().length > 0 && !inputBlocked && !isAssistantWorking

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl overflow-hidden border-white/10 bg-[#050816]/95 p-0 text-white shadow-[0_40px_120px_rgba(5,8,22,0.8)] sm:rounded-[2rem]">
        <div className="relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.18),_transparent_32%),radial-gradient(circle_at_80%_20%,_rgba(244,114,182,0.14),_transparent_30%),linear-gradient(180deg,_rgba(7,12,30,0.96),_rgba(3,6,20,0.98))]" />
          <div className="relative grid gap-6 p-6 md:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.85fr)] md:p-8">
            <div className="space-y-5">
              <DialogHeader className="space-y-2 text-left">
                <div className="flex items-center gap-2">
                  <div className="inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.18em] text-cyan-100/85">
                    <Sparkles className="h-3.5 w-3.5" />
                    Voice assistant
                  </div>
                  {jarvisMode && (
                    <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.18em] text-emerald-200">
                      <span className="relative flex h-2 w-2">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                      </span>
                      Jarvis Active
                    </div>
                  )}
                  {jarvisMode && onExitJarvisMode && (
                    <button
                      type="button"
                      onClick={onExitJarvisMode}
                      className="inline-flex w-fit items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-200 hover:bg-white/10"
                    >
                      <MicOff className="h-3 w-3" />
                      Exit hands-free
                    </button>
                  )}
                </div>
                <DialogTitle className="text-2xl font-semibold tracking-tight text-white">
                  Talk to ScholarCal
                </DialogTitle>
                <DialogDescription className="max-w-2xl text-sm text-slate-300">
                  Use voice to capture scheduling requests, then keep the same propose, validate, confirm, and commit flow underneath.
                </DialogDescription>
              </DialogHeader>

              <VoiceOrb
                isListening={isListening}
                isSpeaking={isSpeaking}
                isAssistantWorking={isAssistantWorking}
              />

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-slate-300">
                    <Radio className="h-3.5 w-3.5" />
                    Live transcript
                  </div>
                  <div className="min-h-[5.5rem] text-sm leading-6 text-white/95">
                    {transcriptPreview || 'Press Start listening and speak your request.'}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-slate-300">
                    <Bot className="h-3.5 w-3.5" />
                    Assistant status
                  </div>
                  <div className="text-sm leading-6 text-white/95">{statusMessage}</div>
                  {lastAssistantMessage && (
                    <div className="mt-3 border-t border-white/10 pt-3 text-xs leading-5 text-slate-300">
                      Last reply: {lastAssistantMessage}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="mb-3 text-xs font-medium uppercase tracking-[0.16em] text-slate-300">
                  Interaction mode
                  {jarvisMode && <span className="ml-2 text-emerald-300">(locked in Jarvis mode)</span>}
                </div>
                <div className="grid gap-2">
                  {VOICE_MODE_DEFINITIONS.map((mode) => (
                    <Button
                      key={mode.mode}
                      type="button"
                      variant={interactionMode === mode.mode ? 'secondary' : 'outline'}
                      className={cn(
                        'h-auto justify-start rounded-xl border-white/10 px-3 py-3 text-left text-white hover:bg-white/10',
                        interactionMode === mode.mode ? 'bg-white/15' : 'bg-white/5',
                        jarvisMode && 'pointer-events-none opacity-60',
                      )}
                      onClick={() => onInteractionModeChange(mode.mode)}
                      disabled={jarvisMode}
                    >
                      <span className="block text-sm font-medium">{mode.label}</span>
                      <span className="block text-xs text-slate-300">{mode.description}</span>
                    </Button>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-5 text-slate-300">
                  {jarvisMode
                    ? 'Jarvis mode uses conversation mode with continuous listening and auto-resume.'
                    : interactionMode === 'transcribe'
                      ? 'Capture your request as text first, then send it through the assistant without spoken playback.'
                      : 'Capture speech, submit automatically, and optionally let the assistant answer out loud.'}
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">Assistant voice replies</div>
                    <div className="text-xs leading-5 text-slate-300">
                      Optional spoken playback for conversation mode.
                    </div>
                  </div>
                  <Switch
                    checked={playbackEnabled}
                    onCheckedChange={onPlaybackEnabledChange}
                    aria-label="Enable spoken assistant replies"
                  />
                </div>

                {playbackEnabled && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={playbackEngine === 'browser' ? 'secondary' : 'outline'}
                      className={cn('h-8 border-white/10 bg-white/5 text-xs text-white hover:bg-white/10', playbackEngine === 'browser' && 'bg-white/15')}
                      disabled={!browserPlaybackSupported}
                      onClick={() => onPlaybackEngineChange('browser')}
                    >
                      <Volume2 className="mr-1.5 h-3.5 w-3.5" />
                      Browser
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={playbackEngine === 'elevenlabs' ? 'secondary' : 'outline'}
                      className={cn('h-8 border-white/10 bg-white/5 text-xs text-white hover:bg-white/10', playbackEngine === 'elevenlabs' && 'bg-white/15')}
                      onClick={() => onPlaybackEngineChange('elevenlabs')}
                    >
                      <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                      ElevenLabs
                    </Button>
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-xs font-medium uppercase tracking-[0.16em] text-slate-300">Status</div>
                <div className="mt-2 text-sm leading-6 text-white/95">
                  {!recognitionSupported
                    ? captureSupported
                      ? 'Live preview is unavailable here, but recorded voice transcription still works.'
                      : 'This browser does not expose a supported microphone capture pipeline.'
                    : !captureSupported
                      ? 'Microphone recording is unavailable in this browser.'
                    : inputBlocked
                      ? 'Resolve the pending assistant action before starting another voice request.'
                      : isTranscribing
                        ? 'Transcribing your recorded audio...'
                      : statusMessage}
                </div>
                {errorMessage && (
                  <div className="mt-3 rounded-xl border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-100">
                    <div>{errorMessage}</div>
                    <button
                      type="button"
                      onClick={onDismissError}
                      className="mt-2 text-xs font-medium text-red-100/90 underline underline-offset-4"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="lg"
                  onClick={onToggleListening}
                  disabled={(!captureSupported || inputBlocked || isAssistantWorking || isTranscribing) && !isListening}
                  className="h-11 flex-1 min-w-[12rem] bg-white text-slate-950 hover:bg-slate-100"
                >
                  {isListening ? <MicOff className="mr-2 h-4 w-4" /> : <Mic className="mr-2 h-4 w-4" />}
                  {isListening ? 'Stop listening' : 'Start listening'}
                </Button>

                {canSendTranscript && (
                  <Button
                    type="button"
                    size="lg"
                    variant="secondary"
                    onClick={onSendTranscript}
                    className="h-11 min-w-[10rem] bg-cyan-400/15 text-cyan-50 hover:bg-cyan-400/20"
                  >
                    <Send className="mr-2 h-4 w-4" />
                    Send transcript
                  </Button>
                )}

                {isSpeaking && (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    onClick={onStopPlayback}
                    className="h-11 min-w-[9rem] border-white/15 bg-white/5 text-white hover:bg-white/10"
                  >
                    <Square className="mr-2 h-4 w-4" />
                    Stop voice
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-300">
                {isAssistantWorking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : playbackEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                <span>
                  {interactionMode === 'conversation'
                    ? 'Conversation mode auto-submits each captured request.'
                    : 'Transcribe mode keeps the transcript editable before you send it.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
