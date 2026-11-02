import { useCallback, useEffect, useRef, useState } from 'react'
import { equalPower } from '../lib/dj'
import type { DeckSlot } from '../lib/dj'
import { useDeck } from '../hooks/useDeck'
import { DeckPanel } from './DeckPanel'
import { Crossfader, type CrossfaderHandle } from './Crossfader'
import { Playlist, type PlaylistHandle } from './Playlist'
import { Soundboard } from './Soundboard'
import { useScratch } from '../hooks/useScratch'

type MixerProps = {
  deckUrls: Record<DeckSlot, string>
}

type DeckApi = ReturnType<typeof useDeck>

const NEAR_END_LEAD = 8

export function Mixer({ deckUrls }: MixerProps) {
  const deckA = useDeck('A', deckUrls.A)
  const deckB = useDeck('B', deckUrls.B)

  const [trackA, setTrackA] = useState<string | null>(null)
  const [trackB, setTrackB] = useState<string | null>(null)
  const [startA, setStartA] = useState(0)
  const [startB, setStartB] = useState(0)
  const [thumbA, setThumbA] = useState<string | null>(null)
  const [thumbB, setThumbB] = useState<string | null>(null)

  const [cross, setCross] = useState(0.5)
  const [volA, setVolA] = useState(0.9)
  const [volB, setVolB] = useState(0.9)
  const [blend, setBlend] = useState(8)
  const [pflDeck, setPflDeck] = useState<DeckSlot | null>(null)

  const crossfaderRef = useRef<CrossfaderHandle | null>(null)
  const playlistRef = useRef<PlaylistHandle | null>(null)
  const autoAdvanceRef = useRef(false)
  const scratchLoopRef = useRef<HTMLAudioElement | null>(null)
  const deckARef = useRef<DeckApi>(deckA)
  const deckBRef = useRef<DeckApi>(deckB)
  deckARef.current = deckA
  deckBRef.current = deckB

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

  const deckFor = useCallback(
    (slot: DeckSlot) => (slot === 'A' ? deckARef.current : deckBRef.current),
    [],
  )

  const { left: leftGain, right: rightGain } = equalPower(cross)

  // Volume: equal power law with smooth ocean faders
  useEffect(() => {
    if (pflDeck === 'A') {
      deckA.setVolume(volA)
      deckB.setVolume(0)
      return
    }
    if (pflDeck === 'B') {
      deckA.setVolume(0)
      deckB.setVolume(volB)
      return
    }
    deckA.setVolume(volA * leftGain)
    deckB.setVolume(volB * rightGain)
  }, [cross, volA, volB, pflDeck, deckA, deckB, leftGain, rightGain])

  useEffect(() => {
    const release = () => setPflDeck(null)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [])

  const loadToDeck = useCallback((slot: DeckSlot, videoId: string, startSeconds: number, thumb?: string | null) => {
    if (slot === 'A') {
      setTrackA(videoId)
      setStartA(startSeconds)
      setThumbA(thumb ?? null)
    } else {
      setTrackB(videoId)
      setStartB(startSeconds)
      setThumbB(thumb ?? null)
    }
  }, [])

  const startDeck = useCallback((slot: DeckSlot) => {
    deckFor(slot).play()
  }, [deckFor])

  const autoAdvance = useCallback(
    async (outgoing: DeckSlot) => {
      if (autoAdvanceRef.current) return
      const { left, right } = equalPower(cross)
      const isLeft = outgoing === 'A'
      if (isLeft ? left < right : right <= left) return

      const incoming: DeckSlot = outgoing === 'A' ? 'B' : 'A'
      const target = incoming === 'B' ? 1 : 0
      autoAdvanceRef.current = true
      try {
        const currentIncoming = incoming === 'A' ? trackA : trackB
        if (!currentIncoming) {
          const next = playlistRef.current?.takeNext()
          if (next) {
            loadToDeck(incoming, next.videoId, next.startSeconds, next.thumbnailUrl)
            deckFor(incoming).load(next.videoId, next.startSeconds)
          }
        }
        await crossfaderRef.current?.mixTo(target, blend)
        const follow = playlistRef.current?.takeNext()
        if (follow) {
          loadToDeck(outgoing, follow.videoId, follow.startSeconds, follow.thumbnailUrl)
          deckFor(outgoing).load(follow.videoId, follow.startSeconds)
        }
      } catch {
        /* cancelled by the user */
      } finally {
        autoAdvanceRef.current = false
      }
    },
    [blend, cross, deckFor, loadToDeck, trackA, trackB],
  )

  const scratchA = useScratch({
    getTime: () => deckARef.current.time,
    getDuration: () => deckARef.current.duration,
    isPlaying: () => deckARef.current.playing,
    pause: () => deckARef.current.pause(),
    play: () => deckARef.current.play(),
    seekTo: (seconds) => deckARef.current.seekTo(seconds),
    scratchLoop: () => scratchLoopRef.current,
  })

  const scratchB = useScratch({
    getTime: () => deckBRef.current.time,
    getDuration: () => deckBRef.current.duration,
    isPlaying: () => deckBRef.current.playing,
    pause: () => deckBRef.current.pause(),
    play: () => deckBRef.current.play(),
    seekTo: (seconds) => deckBRef.current.seekTo(seconds),
    scratchLoop: () => scratchLoopRef.current,
  })

  useEffect(() => {
    if (!deckA.playing || trackA === null) return
    if (deckA.duration > 0 && deckA.duration - deckA.time <= NEAR_END_LEAD) {
      void autoAdvance('A')
    }
  }, [autoAdvance, deckA.duration, deckA.playing, deckA.time, trackA])

  useEffect(() => {
    if (!deckB.playing || trackB === null) return
    if (deckB.duration > 0 && deckB.duration - deckB.time <= NEAR_END_LEAD) {
      void autoAdvance('B')
    }
  }, [autoAdvance, deckB.duration, deckB.playing, deckB.time, trackB])

  const handleA = (videoId: string, start: number, thumb?: string | null) => {
    loadToDeck('A', videoId, start, thumb)
  }

  const handleB = (videoId: string, start: number, thumb?: string | null) => {
    loadToDeck('B', videoId, start, thumb)
  }

  const deckAActive = leftGain >= rightGain
  const deckBActive = rightGain > leftGain

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <DeckPanel
          slot="A"
          deck={deckA}
          label="DECK A (1)"
          videoId={trackA}
          startSeconds={startA}
          thumbnailUrl={thumbA}
          active={deckAActive}
          onLoad={handleA}
          onNearEnd={() => void autoAdvance('A')}
          onEnded={() => void autoAdvance('A')}
          scratch={scratchA}
        />
        <DeckPanel
          slot="B"
          deck={deckB}
          label="DECK B (2)"
          videoId={trackB}
          startSeconds={startB}
          thumbnailUrl={thumbB}
          active={deckBActive}
          onLoad={handleB}
          onNearEnd={() => void autoAdvance('B')}
          onEnded={() => void autoAdvance('B')}
          scratch={scratchB}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_minmax(18rem,1.4fr)_1fr]">
        <ChannelStrip
          slot="A"
          deck={deckA}
          videoId={trackA}
          thumbnailUrl={thumbA}
          volume={volA}
          onVolumeChange={setVolA}
          pfl={pflDeck === 'A'}
          onPfl={() => setPflDeck('A')}
          scratch={scratchA}
        />

        <div className="order-first col-span-2 md:order-none md:col-span-1">
          <Crossfader
            ref={crossfaderRef}
            value={cross}
            onChange={setCross}
            onMixStart={(target) => startDeck(target === 1 ? 'B' : 'A')}
            durationSec={blend}
            onDurationChange={setBlend}
          >
            <Soundboard />
          </Crossfader>
        </div>

        <ChannelStrip
          slot="B"
          deck={deckB}
          videoId={trackB}
          thumbnailUrl={thumbB}
          volume={volB}
          onVolumeChange={setVolB}
          pfl={pflDeck === 'B'}
          onPfl={() => setPflDeck('B')}
          scratch={scratchB}
        />
      </div>

      <Playlist
        ref={playlistRef}
        onLoadToDeck={(slot, track) => {
          loadToDeck(slot, track.videoId, track.startSeconds, track.thumbnailUrl)
          deckFor(slot).load(track.videoId, track.startSeconds)
        }}
      />
    </div>
  )
}

function ChannelStrip(props: {
  slot: DeckSlot
  deck: DeckApi
  videoId: string | null
  thumbnailUrl: string | null
  volume: number
  onVolumeChange: (value: number) => void
  pfl: boolean
  onPfl: () => void
  scratch: ReturnType<typeof useScratch>
}) {
  const accent = props.slot === 'A' ? 'sky' : 'teal'
  return (
    <div className="flex min-h-0 flex-col rounded-xl border border-cyan-950/60 bg-gradient-to-b from-slate-950 via-[#071326] to-slate-950 p-2 shadow-lg ring-1 ring-cyan-500/10">
      <p className="mb-1 text-center text-[9px] uppercase tracking-[0.3em] text-cyan-400/80 font-bold">
        Channel · {props.slot}
      </p>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
        <div className="flex min-h-0 flex-col items-center justify-center gap-2 border-r border-slate-800/80 pr-2">
          <VinylPlatter
            slot={props.slot}
            videoId={props.videoId}
            thumbnailUrl={props.thumbnailUrl}
            spinning={props.deck.playing}
            scratch={props.scratch}
          />
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              disabled={!props.videoId}
              title="Hold to solo this deck"
              onPointerDown={(event) => {
                event.preventDefault()
                if (props.videoId) props.onPfl()
              }}
              className={`flex h-[3.25rem] w-10 flex-col items-center justify-center gap-0.5 rounded-lg border-2 text-[8px] font-bold uppercase tracking-wider shadow-md transition disabled:opacity-40 ${
                props.pfl
                  ? 'border-cyan-300 bg-cyan-500/25 text-cyan-100 shadow-[0_0_16px_rgba(6,182,212,0.6)]'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-cyan-500 hover:bg-slate-800'
              }`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <path d="M3 18v-6a9 9 0 0118 0v6" />
                <path d="M21 19a2 2 0 01-2 2h-1a2 2 0 01-2-2v-3a2 2 0 012-2h3zM3 19a2 2 0 002 2h1a2 2 0 002-2v-3a2 2 0 00-2-2H3z" />
              </svg>
              PFL
            </button>
            <span className="max-w-[4.5rem] text-center text-[8px] leading-tight text-slate-500">hold</span>
          </div>
        </div>
        <div className="flex min-h-0 items-center justify-center">
          <VerticalFader
            accent={accent}
            value={props.volume}
            onChange={props.onVolumeChange}
            disabled={!props.videoId}
          />
        </div>
      </div>
    </div>
  )
}

function VerticalFader(props: {
  accent: 'sky' | 'teal'
  value: number
  onChange: (value: number) => void
  disabled: boolean
}) {
  const color = props.accent === 'sky' ? 'text-sky-400' : 'text-teal-400'
  return (
    <div className="flex flex-col items-center justify-center gap-1">
      <div className="relative flex h-[9.25rem] w-12 shrink-0 items-center justify-center">
        <div className="absolute inset-y-3 left-1/2 w-3.5 -translate-x-1/2 rounded-full bg-gradient-to-b from-slate-800 via-slate-950 to-black shadow-[inset_0_2px_8px_rgba(0,0,0,0.95)] ring-1 ring-cyan-900/60" />
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={props.value}
          disabled={props.disabled}
          onChange={(event) => props.onChange(Number(event.target.value))}
          aria-label="Channel volume"
          className={`channel-fader absolute left-1/2 top-1/2 h-10 w-[11rem] -translate-x-1/2 -translate-y-1/2 -rotate-90 cursor-pointer disabled:opacity-40 ${color}`}
        />
      </div>
      <div className="flex flex-col items-center gap-0.5 text-slate-400">
        <VolumeGlyph accent={props.accent} />
        <span className="font-mono text-[10px] tabular-nums text-cyan-300">{Math.round(props.value * 100)}</span>
      </div>
    </div>
  )
}

function VolumeGlyph({ accent }: { accent: 'sky' | 'teal' }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className={accent === 'sky' ? 'text-sky-400/90' : 'text-teal-400/90'}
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
  // Ocean platter grooves: Dark navy to deep ocean teal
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