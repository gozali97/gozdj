import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeckSlot, Track } from '../lib/dj'
import { useDeck } from '../hooks/useDeck'
import { DeckPanel } from './DeckPanel'
import { Playlist, type PlaylistHandle } from './Playlist'
import { SoundPanel } from './SoundPanel'
import { SplitPanes } from './SplitPanes'
import { Soundboard } from './Soundboard'
import { useScratch } from '../hooks/useScratch'

type MixerProps = {
  deckUrl: string
}

type DeckApi = ReturnType<typeof useDeck>

type Loaded = {
  videoId: string
  startSeconds: number
  thumbnailUrl: string | null
  /** Playlist row the video came from; null for a URL pasted straight onto the deck. */
  trackId: string | null
}

const VOLUME_KEY = 'gozStudio.volume'
const REPEAT_KEY = 'gozStudio.playlist.repeat'

// YouTube error codes that mean "this video will never play here": bad id, removed, embedding blocked.
const UNPLAYABLE = new Set([2, 5, 100, 101, 150, 152, 153])
const MAX_SKIPS = 5

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage blocked */
  }
}

export function Mixer({ deckUrl }: MixerProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [volume, setVolume] = useState(() => {
    const value = Number(stored(VOLUME_KEY) ?? '0.9')
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.9
  })
  const [repeat, setRepeat] = useState(() => stored(REPEAT_KEY) === '1')

  const playlistRef = useRef<PlaylistHandle | null>(null)
  const scratchLoopRef = useRef<HTMLAudioElement | null>(null)
  const repeatRef = useRef(repeat)
  repeatRef.current = repeat
  // True while the playlist is driving the deck: only then are unplayable videos skipped.
  const continuousRef = useRef(false)
  const skipsRef = useRef(0)
  const skipTimerRef = useRef<number | null>(null)
  const lastAdvanceRef = useRef(0)
  const advanceRef = useRef<() => void>(() => undefined)

  const deck = useDeck('A', deckUrl, {
    onEnded: () => advanceRef.current(),
    onError: (code) => {
      if (!continuousRef.current || !UNPLAYABLE.has(code) || skipsRef.current >= MAX_SKIPS) return
      skipsRef.current += 1
      if (skipTimerRef.current !== null) window.clearTimeout(skipTimerRef.current)
      // Long enough to read why the track is being skipped.
      skipTimerRef.current = window.setTimeout(() => {
        skipTimerRef.current = null
        advanceRef.current()
      }, 2500)
    },
  })
  const deckRef = useRef<DeckApi>(deck)
  deckRef.current = deck

  const cancelSkip = useCallback(() => {
    if (skipTimerRef.current !== null) window.clearTimeout(skipTimerRef.current)
    skipTimerRef.current = null
  }, [])

  useEffect(() => cancelSkip, [cancelSkip])

  /** Loads a playlist track and starts it; from here the playlist continues on its own. */
  const playTrack = useCallback(
    (track: Track) => {
      cancelSkip()
      continuousRef.current = true
      lastAdvanceRef.current = Date.now()
      setLoaded({
        videoId: track.videoId,
        startSeconds: track.startSeconds,
        thumbnailUrl: track.thumbnailUrl,
        trackId: track.id,
      })
      deckRef.current.load(track.videoId, track.startSeconds, true)
    },
    [cancelSkip],
  )

  advanceRef.current = () => {
    // A load makes the player report the old video's end once more; that must not skip a track.
    if (Date.now() - lastAdvanceRef.current < 800) return
    const next = playlistRef.current?.neighbor(1, repeatRef.current) ?? null
    if (next) playTrack(next)
    else continuousRef.current = false
  }

  /** A video put on the deck by hand (pasted URL or dragged row): cued, the user presses play. */
  const loadManual = useCallback(
    (videoId: string, startSeconds: number, thumbnailUrl?: string | null, trackId?: string | null) => {
      cancelSkip()
      continuousRef.current = false
      setLoaded({ videoId, startSeconds, thumbnailUrl: thumbnailUrl ?? null, trackId: trackId ?? null })
    },
    [cancelSkip],
  )

  useEffect(() => {
    if (deck.playing) skipsRef.current = 0
  }, [deck.playing])

  // The setter is stable; `deck` itself is a new object on every player tick.
  const setDeckVolume = deck.setVolume
  useEffect(() => {
    setDeckVolume(volume)
    store(VOLUME_KEY, String(volume))
  }, [volume, setDeckVolume])

  useEffect(() => {
    store(REPEAT_KEY, repeat ? '1' : '0')
  }, [repeat])

  useEffect(() => {
    const audio = new Audio('/naymyokyaw-dj-scratch-pattern-4-452583.mp3')
    audio.loop = true
    audio.preload = 'auto'
    scratchLoopRef.current = audio
    return () => {
      audio.pause()
      scratchLoopRef.current = null
    }
  }, [])

  const scratch = useScratch({
    getTime: () => deckRef.current.time,
    getDuration: () => deckRef.current.duration,
    isPlaying: () => deckRef.current.playing,
    pause: () => deckRef.current.pause(),
    play: () => deckRef.current.play(),
    seekTo: (seconds) => deckRef.current.seekTo(seconds),
    scratchLoop: () => scratchLoopRef.current,
  })

  const videoId = loaded?.videoId ?? null

  return (
    <div className="flex flex-col gap-2">
      <SplitPanes
        storageKey="gozStudio.split"
        label="Resize the visualizer and the video deck"
        left={<SoundPanel />}
        right={
          <DeckPanel
            slot="A"
            deck={deck}
            label="DECK"
            videoId={videoId}
            startSeconds={loaded?.startSeconds ?? 0}
            thumbnailUrl={loaded?.thumbnailUrl ?? null}
            active
            onLoad={loadManual}
            scratch={scratch}
          />
        }
      />

      <div className="grid grid-cols-1 gap-2 md:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex items-center gap-3 rounded-xl border border-cyan-950/60 bg-gradient-to-b from-slate-950 via-[#071326] to-slate-950 p-2.5 shadow-lg ring-1 ring-cyan-500/10">
          <VinylPlatter
            slot="A"
            videoId={videoId}
            thumbnailUrl={loaded?.thumbnailUrl ?? null}
            spinning={deck.playing}
            scratch={scratch}
          />
          <div className="flex min-w-[11rem] flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-[0.3em] text-cyan-400">Volume</span>
              <span className="flex items-center gap-1 text-slate-400">
                <VolumeGlyph />
                <span className="font-mono text-[10px] tabular-nums text-cyan-300">{Math.round(volume * 100)}</span>
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(event) => setVolume(Number(event.target.value))}
              aria-label="Deck volume"
              className="channel-vol-horizontal h-6 w-full"
            />
            <span className="text-[9px] leading-tight text-slate-500">Drag the platter in a circle to scratch</span>
          </div>
        </div>

        <div className="rounded-xl border border-cyan-900/40 bg-gradient-to-b from-slate-900/90 to-slate-950/95 p-2.5">
          <Soundboard />
        </div>
      </div>

      <Playlist
        ref={playlistRef}
        currentId={loaded?.trackId ?? null}
        playing={deck.playing}
        repeat={repeat}
        onRepeatChange={setRepeat}
        onPlay={playTrack}
      />
    </div>
  )
}

function VolumeGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className="text-sky-400/90"
    >
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M15.54 8.46a5 5 0 010 7.07" />
      <path d="M17.66 6.34a8 8 0 010 11.32" />
    </svg>
  )
}

function VinylPlatter(props: {
  slot: DeckSlot
  videoId: string | null
  thumbnailUrl: string | null
  spinning: boolean
  scratch: ReturnType<typeof useScratch>
}) {
  const holderRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const thumbnail = props.thumbnailUrl
  const gradient =
    props.slot === 'A'
      ? 'from-sky-950 via-slate-900 to-black'
      : 'from-teal-950 via-slate-900 to-black'
  const ringAccent = props.slot === 'A' ? 'ring-sky-500/30' : 'ring-teal-500/30'
  const interactive = Boolean(props.videoId)
  const style = props.scratch.active ? { transform: `rotate(${props.scratch.angle}deg)` } : undefined

  return (
    <div className="flex flex-col items-center">
      <div
        ref={holderRef}
        data-platter-active={props.scratch.active ? 'true' : 'false'}
        tabIndex={interactive ? 0 : undefined}
        role={interactive ? 'slider' : undefined}
        aria-label={interactive ? 'Vinyl platter: drag in a circle to scrub audio' : undefined}
        onPointerDown={(event) => {
          if (!interactive) return
          event.preventDefault()
          holderRef.current?.setPointerCapture(event.pointerId)
          draggingRef.current = true
          props.scratch.onStart({ clientX: event.clientX, clientY: event.clientY }, event.currentTarget)
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current) return
          props.scratch.onMove({ clientX: event.clientX, clientY: event.clientY })
        }}
        onPointerUp={(event) => {
          if (!draggingRef.current) return
          draggingRef.current = false
          try {
            holderRef.current?.releasePointerCapture(event.pointerId)
          } catch {
            /* capture already gone */
          }
          props.scratch.onEnd()
        }}
        onPointerCancel={() => {
          if (!draggingRef.current) return
          draggingRef.current = false
          props.scratch.onEnd()
        }}
        className={`relative h-[5.25rem] w-[5.25rem] shrink-0 touch-none select-none rounded-full ring-2 ${ringAccent} ${
          interactive ? 'cursor-grab active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300' : ''
        } ${props.spinning && !props.scratch.active ? 'animate-vinyl-spin' : ''}`}
        style={style}
      >
        <div className={`absolute inset-0 rounded-full bg-gradient-to-br ${gradient} shadow-[inset_0_0_24px_rgba(0,0,0,0.9),0_8px_24px_rgba(8,145,178,0.25)]`} />
        <div
          className="absolute inset-[3%] rounded-full opacity-80"
          style={{ background: 'repeating-radial-gradient(circle at 50% 50%, transparent 0px, transparent 2px, rgba(14,165,233,0.18) 2px, rgba(14,165,233,0.18) 3px)' }}
        />
        <div className="absolute inset-[3%] rounded-full ring-1 ring-cyan-400/20" />
        <div className="absolute inset-[22%] overflow-hidden rounded-full border-[5px] border-slate-950 shadow-[inset_0_2px_8px_rgba(0,0,0,0.95)]">
          {thumbnail ? (
            <img src={thumbnail} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-slate-900 text-[10px] uppercase tracking-widest text-cyan-500/70 font-bold">
              ocean
            </div>
          )}
        </div>
        <div className="absolute left-1/2 top-1/2 z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-cyan-400 to-slate-900 shadow-md ring-1 ring-cyan-200/50" />
      </div>
      <span className="sr-only">{props.spinning ? 'playing' : 'stopped'}</span>
    </div>
  )
}

export type { DeckApi }
