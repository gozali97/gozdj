import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeckSlot } from '../lib/dj'
import { formatClock, parseVideoId } from '../lib/dj'
import type { DeckApi } from './Mixer'
import type { ScratchHooks } from '../hooks/useScratch'
import { api } from '../wails'
import { EffectsRack } from './EffectsRack'
import type { VDJEffectType } from '../lib/effects'

type DeckPanelProps = {
  slot: DeckSlot
  deck: DeckApi
  label: string
  videoId: string | null
  startSeconds: number
  thumbnailUrl: string | null
  active: boolean
  onLoad: (videoId: string, startSeconds: number, thumbnailUrl?: string | null) => void
  onNearEnd: () => void
  onEnded: () => void
  scratch: ScratchHooks
  otherDeckBpm?: number
  onBpmChange?: (bpm: number) => void
}

type Meta = {
  title: string
  authorName: string
  thumbnailUrl: string
}

const LOOP_SIZES = [1, 2, 4, 8, 16]

export function DeckPanel(props: DeckPanelProps) {
  const { slot, deck } = props
  const [input, setInput] = useState('')
  const [meta, setMeta] = useState<Meta | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(props.deck.error)
  const [dragOver, setDragOver] = useState(false)

  // Alternate upload suggestion
  const [alternates, setAlternates] = useState<Array<{ videoId: string; title: string; authorName: string }>>([])
  const [searchingAlt, setSearchingAlt] = useState(false)

  // VirtualDJ Features
  const [pitch, setPitch] = useState(0)
  const [bpm] = useState(128.0)
  const [activeLoop, setActiveLoop] = useState<number | null>(null)
  const [loopStart, setLoopStart] = useState<number | null>(null)
  const [hotCues, setHotCues] = useState<(number | null)[]>([null, null, null, null])

  // VirtualDJ FX state
  const [activeEffect, setActiveEffect] = useState<VDJEffectType>('filter')
  const [fxActive, setFxActive] = useState(false)
  const [fxParams, setFxParams] = useState<Record<string, number>>({})

  // Pitch bend nudge offset
  const [bend, setBend] = useState<number | null>(null)

  // Scrubber drag state
  const [isSeeking, setIsSeeking] = useState(false)
  const [seekTime, setSeekTime] = useState(0)
  const nearEndFired = useRef(false)

  const accentRing =
    slot === 'A'
      ? 'border-sky-400 shadow-[0_0_28px_rgba(56,189,248,0.4)] ring-1 ring-sky-400/40'
      : 'border-teal-400 shadow-[0_0_28px_rgba(45,212,191,0.4)] ring-1 ring-teal-400/40'

  useEffect(() => {
    setError(deck.error)
    if (deck.error && meta?.title) {
      // Find alternate upload automatically
      setSearchingAlt(true)
      api.playlistItems(`https://www.youtube.com/results?search_query=${encodeURIComponent(meta.title)}`)
        .then((res) => {
          if (res && res.items) {
            const alts = res.items
              .filter((it) => it.videoId !== props.videoId)
              .slice(0, 3)
            setAlternates(alts)
          }
        })
        .catch(() => undefined)
        .finally(() => setSearchingAlt(false))
    }
  }, [deck.error, meta?.title, props.videoId])

  useEffect(() => {
    nearEndFired.current = false
    setHotCues([null, null, null, null])
    setActiveLoop(null)
    setLoopStart(null)
    setPitch(0)
    setAlternates([])
  }, [props.videoId])

  useEffect(() => {
    if (!props.videoId) {
      setMeta(null)
      return
    }
    let cancelled = false
    setLoading(true)
    api
      .videoMeta(`https://www.youtube.com/watch?v=${props.videoId}`)
      .then((result) => {
        if (cancelled) return
        setMeta({
          title: result.title || '',
          authorName: result.authorName || '',
          thumbnailUrl: result.thumbnailUrl || '',
        })
      })
      .catch(() => {
        if (!cancelled) setMeta(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [props.videoId])

  useEffect(() => {
    const baseRate = 1 + pitch / 100
    const finalRate = bend !== null ? baseRate + bend : baseRate
    deck.setPlaybackRate(finalRate)
  }, [pitch, bend, deck])

  useEffect(() => {
    if (!deck.playing || activeLoop === null || loopStart === null) return
    const beatSec = 60 / bpm
    const loopDuration = activeLoop * beatSec
    if (deck.time >= loopStart + loopDuration) {
      deck.seekTo(loopStart)
    }
  }, [deck.time, deck.playing, activeLoop, loopStart, bpm, deck])

  useEffect(() => {
    if (!deck.playing || deck.duration <= 10) return
    if (nearEndFired.current) return
    if (deck.time > 10 && deck.duration - deck.time <= 8) {
      nearEndFired.current = true
      props.onNearEnd()
    }
  }, [deck.duration, deck.playing, deck.time, props])

  const commit = useCallback(
    (raw: string) => {
      const videoId = parseVideoId(raw)
      if (!videoId) {
        setError('Could not read a YouTube id from that URL.')
        return
      }
      setError(null)
      setAlternates([])
      setInput(`https://www.youtube.com/watch?v=${videoId}`)
      props.onLoad(videoId, 0, null)
      deck.load(videoId, 0)
    },
    [deck, props],
  )

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragOver(false)
    const payload = event.dataTransfer.getData('application/x-djx-track')
    if (payload) {
      try {
        const parsed = JSON.parse(payload) as { videoId?: string; startSeconds?: number; thumbnailUrl?: string }
        if (parsed.videoId) {
          props.onLoad(parsed.videoId, parsed.startSeconds ?? 0, parsed.thumbnailUrl ?? null)
          deck.load(parsed.videoId, parsed.startSeconds ?? 0)
          return
        }
      } catch {
        /* fall through */
      }
    }
    const raw = event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain')
    if (raw) commit(raw)
  }

  const triggerHotCue = (index: number) => {
    const cue = hotCues[index]
    if (cue !== null) {
      deck.seekTo(cue)
      if (!deck.playing) deck.play()
    } else {
      const next = [...hotCues]
      next[index] = deck.time
      setHotCues(next)
    }
  }

  const clearHotCue = (e: React.MouseEvent, index: number) => {
    e.stopPropagation()
    const next = [...hotCues]
    next[index] = null
    setHotCues(next)
  }

  const toggleLoop = (beats: number) => {
    if (activeLoop === beats) {
      setActiveLoop(null)
      setLoopStart(null)
    } else {
      setActiveLoop(beats)
      setLoopStart(deck.time)
    }
  }

  const handleSync = () => {
    if (props.otherDeckBpm && props.otherDeckBpm > 0) {
      const targetPitch = ((props.otherDeckBpm - bpm) / bpm) * 100
      setPitch(Number(targetPitch.toFixed(2)))
    }
  }

  const triggerBrake = () => {
    if (!deck.playing) return
    let curRate = 1 + pitch / 100
    const step = curRate / 15
    const interval = setInterval(() => {
      curRate -= step
      if (curRate <= 0.25) {
        clearInterval(interval)
        deck.pause()
        deck.setPlaybackRate(1 + pitch / 100)
      } else {
        deck.setPlaybackRate(curRate)
      }
    }, 80)
  }

  const frameSrc = deck.src ? `${deck.src}${deck.src.includes('?') ? '&' : '?'}v=1` : ''
  const currentBpm = Number((bpm * (1 + pitch / 100)).toFixed(1))
  const displayTime = isSeeking ? seekTime : deck.time
  const totalDuration = Math.max(1, deck.duration || 1)
  const progressPercent = Math.min(100, Math.max(0, (displayTime / totalDuration) * 100))

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      className={`flex flex-col gap-2 rounded-xl border bg-slate-900/60 p-2.5 transition-all ${
        props.active ? accentRing : 'border-slate-800'
      } ${dragOver ? 'ring-2 ring-cyan-400/80 ring-offset-2 ring-offset-slate-950' : ''}`}
    >
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[11px] font-bold tracking-[0.28em] text-slate-200">{props.label}</h2>
          <span className="rounded bg-cyan-950 px-1.5 py-0.2 font-mono text-[9px] font-bold text-cyan-300 border border-cyan-800/40">
            {currentBpm} BPM
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSync}
            title="Sync tempo with other deck"
            className="rounded bg-sky-900/60 hover:bg-sky-800 px-2 py-0.5 text-[9px] font-black tracking-wider text-sky-200 border border-sky-600/50"
          >
            SYNC
          </button>
          <span
            className={`h-2.5 w-2.5 rounded-full transition-colors ${
              deck.playing ? 'bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)] animate-pulse' : 'bg-slate-700'
            }`}
            aria-label={deck.playing ? 'playing' : 'stopped'}
          />
        </div>
      </div>

      {/* Meta title */}
      {props.videoId ? (
        <div className="rounded border border-cyan-950 bg-slate-950/70 px-2 py-1">
          {loading ? (
            <p className="text-[10px] text-slate-400">Loading…</p>
          ) : meta?.title || meta?.authorName ? (
            <div>
              {meta?.title ? (
                <p className="line-clamp-1 text-[11px] font-semibold leading-tight text-slate-100">{meta.title}</p>
              ) : null}
              {meta?.authorName ? <p className="truncate text-[10px] text-cyan-400/80">{meta.authorName}</p> : null}
            </div>
          ) : (
            <p className="text-[10px] text-slate-400">
              No title · <span className="font-mono text-cyan-300">{props.videoId}</span>
            </p>
          )}
        </div>
      ) : null}

      {/* URL input */}
      <div className="flex shrink-0 gap-1.5">
        <input
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onPaste={(event) => {
            const raw = event.clipboardData.getData('text/plain').trim()
            const videoId = parseVideoId(raw)
            if (videoId) {
              event.preventDefault()
              commit(raw)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit(input)
          }}
          placeholder="Paste YouTube URL"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
        />
        <button
          type="button"
          onClick={() => commit(input)}
          className="shrink-0 rounded-lg bg-gradient-to-r from-sky-500 to-cyan-500 px-3 py-1 text-[11px] font-bold text-slate-950 shadow-md hover:from-sky-400 hover:to-cyan-400 transition"
        >
          Load
        </button>
      </div>

      {/* Error banner + Alternate upload suggestions */}
      {error ? (
        <div className="rounded-lg border border-rose-900/80 bg-rose-950/60 p-2 text-[10px] text-rose-300 flex flex-col gap-1.5">
          <div className="flex items-start gap-1.5">
            <span className="text-rose-400 font-bold">⚠️</span>
            <div className="flex-1">
              <p className="font-semibold">{error}</p>
              <p className="text-[9px] text-rose-400/80 mt-0.5">
                Kreator memblokir embed untuk video ini. Klik upload alternatif di bawah untuk memutar versi lain dari lagu ini:
              </p>
            </div>
          </div>

          {searchingAlt ? (
            <p className="text-[9px] text-slate-400 italic">Mencari upload alternatif…</p>
          ) : alternates.length > 0 ? (
            <div className="flex flex-col gap-1 mt-0.5 border-t border-rose-900/50 pt-1.5">
              <span className="text-[9px] font-bold text-cyan-300 uppercase">Pilih Versi Lain (Playable):</span>
              {alternates.map((alt) => (
                <button
                  key={alt.videoId}
                  type="button"
                  onClick={() => commit(`https://www.youtube.com/watch?v=${alt.videoId}`)}
                  className="flex items-center justify-between rounded bg-slate-900/90 border border-slate-700 px-2 py-1 text-left text-slate-200 hover:border-cyan-400 hover:text-cyan-200 transition"
                >
                  <span className="line-clamp-1 flex-1 text-[10px] font-medium">{alt.title}</span>
                  <span className="shrink-0 rounded bg-cyan-950 px-1.5 py-0.5 text-[8px] font-bold text-cyan-300 ml-2">
                    PLAY
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Main player + Pitch Fader + Transport */}
      <div className="flex min-h-0 items-stretch gap-2">
        <div className="relative flex-1 h-[clamp(7.5rem,22vh,13.75rem)] min-h-[96px] overflow-hidden rounded-lg bg-black ring-1 ring-cyan-900/40">
          {frameSrc ? (
            <iframe
              ref={deck.frameRef}
              src={frameSrc}
              title={`deck-${slot}`}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
              className="h-full w-full"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center px-2 text-center text-[9px] uppercase tracking-widest text-slate-600">
              drop or paste URL
            </div>
          )}
        </div>

        {/* Pitch Slider */}
        <div className="flex flex-col items-center justify-between rounded-lg border border-cyan-950/60 bg-slate-950/80 px-1 py-1 text-[9px]">
          <span className="font-mono text-[8px] text-slate-400">PITCH</span>
          <span className="font-mono text-[9px] font-bold text-cyan-300">
            {pitch > 0 ? `+${pitch.toFixed(1)}` : `${pitch.toFixed(1)}`}%
          </span>
          <div className="relative h-24 w-6 flex items-center justify-center">
            <input
              type="range"
              min={-16}
              max={16}
              step={0.1}
              value={pitch}
              onChange={(e) => setPitch(Number(e.target.value))}
              className="absolute h-6 w-20 -rotate-90 accent-cyan-400 cursor-pointer"
              title="VirtualDJ Tempo Pitch Slider (-16% / +16%)"
            />
          </div>
          <button
            type="button"
            onClick={() => setPitch(0)}
            className="rounded border border-slate-700 bg-slate-900 px-1 text-[8px] text-slate-300 hover:text-white"
          >
            RESET
          </button>
        </div>

        {/* Transport buttons */}
        <div className="flex w-12 shrink-0 flex-col gap-1.5 sm:w-14">
          <button
            type="button"
            onClick={() => deck.play()}
            disabled={!props.videoId}
            title="Play"
            aria-label="Play"
            className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border-x border-t text-[9px] font-bold uppercase tracking-[0.18em] transition disabled:pointer-events-none disabled:opacity-40 ${
              deck.playing
                ? 'border-b-[5px] border-b-cyan-950 border-t-cyan-200/60 border-x-cyan-400/50 bg-gradient-to-b from-sky-400 via-cyan-600 to-blue-900 text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.45),0_0_24px_rgba(6,182,212,0.8)]'
                : 'border-b-[5px] border-b-slate-950 border-t-white/10 border-x-slate-700 bg-gradient-to-b from-slate-700 to-slate-900 text-slate-300 shadow-[inset_0_2px_0_rgba(255,255,255,0.08),0_0_14px_rgba(56,189,248,0.2)] hover:text-cyan-200'
            }`}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>Play</span>
          </button>
          <button
            type="button"
            onClick={() => deck.pause()}
            disabled={!props.videoId}
            title="Pause"
            aria-label="Pause"
            className="relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border-x border-t border-b-[5px] border-b-slate-950 border-t-white/10 border-x-slate-700 bg-gradient-to-b from-slate-700 to-slate-900 text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400 transition hover:text-cyan-200 disabled:pointer-events-none disabled:opacity-40"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
            </svg>
            <span>Pause</span>
          </button>
          <button
            type="button"
            onClick={triggerBrake}
            disabled={!props.videoId || !deck.playing}
            title="VirtualDJ Turntable Brake Stop"
            className="rounded border border-rose-900/60 bg-rose-950/40 py-0.5 text-[8px] font-black uppercase tracking-wider text-rose-300 hover:bg-rose-900 hover:text-white transition disabled:opacity-30"
          >
            BRAKE
          </button>
        </div>
      </div>

      {/* Scrubber progress */}
      <div className="space-y-1">
        <div className="flex justify-between text-[10px] tabular-nums text-slate-400 font-mono">
          <span className="text-cyan-300 font-bold">{formatClock(displayTime)}</span>
          <div className="flex gap-2">
            <button
              type="button"
              onPointerDown={() => setBend(-0.06)}
              onPointerUp={() => setBend(null)}
              onPointerCancel={() => setBend(null)}
              className="rounded bg-slate-800 px-1.5 py-0 text-[8px] text-cyan-300 hover:bg-slate-700 active:bg-cyan-500 active:text-black font-bold"
              title="Pitch Bend -"
            >
              NUDGE –
            </button>
            <button
              type="button"
              onPointerDown={() => setBend(0.06)}
              onPointerUp={() => setBend(null)}
              onPointerCancel={() => setBend(null)}
              className="rounded bg-slate-800 px-1.5 py-0 text-[8px] text-cyan-300 hover:bg-slate-700 active:bg-cyan-500 active:text-black font-bold"
              title="Pitch Bend +"
            >
              NUDGE +
            </button>
          </div>
          <span>{formatClock(deck.duration)}</span>
        </div>

        <div className="relative flex items-center h-4 w-full">
          <div className="absolute inset-y-1.5 inset-x-0 rounded-full bg-slate-950 border border-slate-800 overflow-hidden pointer-events-none">
            <div
              className={`h-full ${
                slot === 'A'
                  ? 'bg-gradient-to-r from-sky-600 via-sky-400 to-cyan-300 shadow-[0_0_10px_rgba(56,189,248,0.7)]'
                  : 'bg-gradient-to-r from-teal-600 via-teal-400 to-cyan-300 shadow-[0_0_10px_rgba(45,212,191,0.7)]'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <input
            type="range"
            min={0}
            max={totalDuration}
            step={0.1}
            value={displayTime}
            onPointerDown={() => {
              setIsSeeking(true)
              setSeekTime(deck.time)
            }}
            onChange={(event) => {
              const next = Number(event.target.value)
              setSeekTime(next)
            }}
            onPointerUp={(event) => {
              const next = Number((event.target as HTMLInputElement).value)
              setIsSeeking(false)
              deck.seekTo(next)
            }}
            aria-label={`deck ${slot} position`}
            disabled={!props.videoId}
            className="relative z-10 w-full h-4 opacity-0 cursor-pointer disabled:cursor-not-allowed"
          />

          <div
            className="absolute top-1/2 -translate-y-1/2 pointer-events-none h-4 w-4 rounded-full bg-white border-2 border-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.9)] -ml-2"
            style={{ left: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Hot Cues & Beat Loops */}
      <div className="grid grid-cols-2 gap-2 border-t border-slate-800/80 pt-2">
        <div className="flex flex-col gap-1">
          <div className="flex justify-between items-center text-[9px] font-bold text-slate-400">
            <span>HOT CUES</span>
            <span className="text-[8px] text-slate-500">Tap to set / jump</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {hotCues.map((cue, idx) => {
              const active = cue !== null
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => triggerHotCue(idx)}
                  className={`group relative flex flex-col items-center justify-center rounded py-1 border transition ${
                    active
                      ? 'border-sky-400 bg-sky-950 text-sky-200 font-bold shadow-[0_0_8px_rgba(56,189,248,0.4)]'
                      : 'border-slate-800 bg-slate-900/80 text-slate-500 hover:border-slate-700'
                  }`}
                >
                  <span className="text-[9px]">CUE {idx + 1}</span>
                  <span className="text-[7px] font-mono">{active ? formatClock(cue) : '--:--'}</span>
                  {active && (
                    <span
                      onClick={(e) => clearHotCue(e, idx)}
                      className="absolute -top-1 -right-1 hidden group-hover:block bg-rose-600 text-white rounded-full w-3.5 h-3.5 text-[8px] leading-tight"
                      title="Clear cue"
                    >
                      ×
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex justify-between items-center text-[9px] font-bold text-slate-400">
            <span>BEAT LOOPS</span>
            <span className="text-[8px] text-slate-500">Quantized roll</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {LOOP_SIZES.map((beats) => {
              const active = activeLoop === beats
              return (
                <button
                  key={beats}
                  type="button"
                  onClick={() => toggleLoop(beats)}
                  className={`rounded py-1 text-center font-bold text-[9px] border transition ${
                    active
                      ? 'border-cyan-400 bg-cyan-950 text-cyan-200 shadow-[0_0_8px_rgba(34,211,238,0.5)] animate-pulse'
                      : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  {beats}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Effects Rack */}
      <EffectsRack
        slot={slot}
        activeEffect={activeEffect}
        onSelectEffect={setActiveEffect}
        onToggleActive={() => setFxActive(!fxActive)}
        isActive={fxActive}
        params={fxParams}
        onParamChange={(key, val) => setFxParams((p) => ({ ...p, [key]: val }))}
      />
    </div>
  )
}