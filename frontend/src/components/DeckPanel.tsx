import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeckSlot } from '../lib/dj'
import { formatClock, parseVideoId, parsePlaylistId } from '../lib/dj'
import type { DeckApi } from './Mixer'
import type { ScratchHooks } from '../hooks/useScratch'
import { api } from '../wails'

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
}

type Meta = {
  title: string
  authorName: string
  thumbnailUrl: string
}

export function DeckPanel(props: DeckPanelProps) {
  const { slot, deck } = props
  const [input, setInput] = useState('')
  const [meta, setMeta] = useState<Meta | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(props.deck.error)
  const [dragOver, setDragOver] = useState(false)
  const [scrubbing, setScrubbing] = useState(false)
  const nearEndFired = useRef(false)

  const accentRing = slot === 'A' ? 'border-fuchsia-400 shadow-[0_0_30px_rgba(232,121,249,0.35)]' : 'border-cyan-400 shadow-[0_0_30px_rgba(34,211,238,0.35)]'
  const accentText = slot === 'A' ? 'accent-fuchsia-500' : 'accent-cyan-500'

  useEffect(() => {
    setError(deck.error)
  }, [deck.error])

  useEffect(() => {
    nearEndFired.current = false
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
    if (!deck.playing || deck.duration <= 0) return
    if (nearEndFired.current) return
    if (deck.duration - deck.time <= 8) {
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
        /* fall through to plain URL */
      }
    }
    const raw = event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain')
    if (raw) commit(raw)
  }

  const frameSrc = deck.src ? `${deck.src}${deck.src.includes('?') ? '&' : '?'}v=1` : ''

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      className={`flex flex-col gap-1.5 rounded-xl border bg-zinc-900/60 p-2 transition-shadow ${
        props.active ? accentRing : 'border-zinc-800'
      } ${dragOver ? 'ring-2 ring-amber-400/70 ring-offset-2 ring-offset-zinc-950' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="shrink-0 text-[11px] font-bold tracking-[0.28em] text-zinc-300">{props.label}</h2>
        <span
          className={`mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${
            deck.playing ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-zinc-600'
          }`}
          aria-label={deck.playing ? 'playing' : 'stopped'}
        />
      </div>

      {props.videoId ? (
        <div className="rounded border border-zinc-800/90 bg-zinc-950/50 px-2 py-1">
          {loading ? (
            <p className="text-[10px] text-zinc-500">Loading…</p>
          ) : meta?.title || meta?.authorName ? (
            <div>
              {meta?.title ? (
                <p className="line-clamp-1 text-[11px] font-semibold leading-tight text-zinc-100">{meta.title}</p>
              ) : null}
              {meta?.authorName ? <p className="truncate text-[10px] text-zinc-500">{meta.authorName}</p> : null}
            </div>
          ) : (
            <p className="text-[10px] text-zinc-600">
              No title · <span className="font-mono text-zinc-500">{props.videoId}</span>
            </p>
          )}
        </div>
      ) : null}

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
              setInput(`https://www.youtube.com/watch?v=${videoId}`)
              props.onLoad(videoId, 0, null)
              deck.load(videoId, 0)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit(input)
          }}
          placeholder="YouTube URL"
          className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => commit(input)}
          className="shrink-0 rounded bg-zinc-200 px-2 py-1 text-[11px] font-semibold text-zinc-900 hover:bg-white"
        >
          Load
        </button>
      </div>

      {error ? <p className="text-[10px] text-rose-400">{error}</p> : null}

      <div className="flex min-h-0 items-stretch gap-1.5">
        <div className="relative h-[clamp(7.5rem,22vh,13.75rem)] min-h-[96px] overflow-hidden rounded-md bg-black">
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
            <div className="flex h-full w-full items-center justify-center px-2 text-center text-[9px] uppercase tracking-widest text-zinc-600">
              drop or paste URL
            </div>
          )}
        </div>

        <div className="flex w-12 shrink-0 flex-col gap-1.5 sm:w-14">
          <button
            type="button"
            onClick={() => deck.play()}
            disabled={!props.videoId}
            title="Play"
            aria-label="Play"
            className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border-x border-t text-[9px] font-bold uppercase tracking-[0.18em] transition disabled:pointer-events-none disabled:opacity-40 ${
              deck.playing
                ? 'border-b-[5px] border-b-emerald-950 border-t-emerald-200/50 border-x-emerald-400/35 bg-gradient-to-b from-emerald-400 via-emerald-600 to-emerald-900 text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.35),0_0_22px_rgba(34,197,94,0.7)]'
                : 'border-b-[5px] border-b-zinc-950 border-t-white/10 border-x-zinc-600 bg-gradient-to-b from-zinc-600 to-zinc-900 text-zinc-400 shadow-[inset_0_2px_0_rgba(255,255,255,0.08),0_0_14px_rgba(56,189,248,0.28)] hover:text-zinc-200'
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
            className="relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border-x border-t border-b-[5px] border-b-zinc-950 border-t-white/10 border-x-zinc-600 bg-gradient-to-b from-zinc-700 to-zinc-950 text-[9px] font-bold uppercase tracking-[0.18em] text-zinc-400 transition hover:text-zinc-200 disabled:pointer-events-none disabled:opacity-40"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
            </svg>
            <span>Pause</span>
          </button>
        </div>
      </div>

      <div className="space-y-0.5">
        <div className="flex justify-between text-[10px] tabular-nums text-zinc-500">
          <span>{formatClock(deck.time)}</span>
          <span>{formatClock(deck.duration)}</span>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(1, deck.duration)}
          step={0.1}
          value={Math.min(deck.time, deck.duration || 1)}
          onPointerDown={() => setScrubbing(true)}
          onPointerUp={() => setScrubbing(false)}
          onChange={(event) => {
            const next = Number(event.target.value)
            if (scrubbing) return
            deck.seekTo(next)
          }}
          onInput={(event) => {
            const next = Number((event.target as HTMLInputElement).value)
            deck.seekTo(next)
          }}
          aria-label={`deck ${slot} position`}
          disabled={!props.videoId}
          className={`w-full ${accentText}`}
        />
      </div>
    </div>
  )
}