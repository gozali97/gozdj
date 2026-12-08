import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { api } from '../wails'
import type { Track } from '../lib/dj'
import { makeTrack, parsePlaylistId, parseVideoId, parseClock, formatLongClock, watchUrl } from '../lib/dj'

export type PlaylistHandle = {
  /** The track delta rows away from the one playing, or null at the end of the list. */
  neighbor: (delta: 1 | -1, wrap: boolean) => Track | null
  items: () => Track[]
}

type PlaylistProps = {
  /** Row id of the track on the deck, or null when the deck plays something outside the list. */
  currentId: string | null
  playing: boolean
  repeat: boolean
  onRepeatChange: (repeat: boolean) => void
  /** Load the track and start it. */
  onPlay: (track: Track) => void
}

const MIN_HEIGHT = 220
const MAX_HEIGHT = 2000
const HEIGHT_KEY = 'gozStudio.playlist.height'

function clampHeight(value: number): number {
  return Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)))
}

function storedHeight(): number | null {
  try {
    const raw = localStorage.getItem(HEIGHT_KEY)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) ? clampHeight(value) : null
  } catch {
    return null
  }
}

export const Playlist = forwardRef<PlaylistHandle, PlaylistProps>(function Playlist(props, ref) {
  const [items, setItems] = useState<Track[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [height, setHeight] = useState<number | null>(storedHeight)
  const itemsRef = useRef<Track[]>([])
  const listRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const hydrated = useRef(false)
  const [loaded, setLoaded] = useState(false)
  const currentIdRef = useRef(props.currentId)
  const lastIndexRef = useRef(0)

  itemsRef.current = items
  currentIdRef.current = props.currentId
  const currentIndex = items.findIndex((item) => item.id === props.currentId)
  // Remembered so that removing the playing row still continues with the row that took its place.
  if (currentIndex >= 0) lastIndexRef.current = currentIndex

  // Load playlist from SQLite on startup
  useEffect(() => {
    if (hydrated.current) return
    hydrated.current = true
    api
      .loadQueue()
      .then((saved) => {
        if (Array.isArray(saved) && saved.length > 0) setItems(saved)
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true))
  }, [])

  // Auto-sync entire playlist to SQLite whenever items change.
  // Never before the stored list has arrived: saving the empty start state would wipe it.
  useEffect(() => {
    if (!loaded) return
    const timer = window.setTimeout(() => {
      void api.saveQueue(items).catch(() => undefined)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [items, loaded])

  const neighbor = useCallback((delta: 1 | -1, wrap: boolean): Track | null => {
    const list = itemsRef.current
    if (list.length === 0) return null
    const index = list.findIndex((item) => item.id === currentIdRef.current)
    let target: number
    if (index >= 0) target = index + delta
    else if (currentIdRef.current === null) target = delta > 0 ? 0 : list.length - 1
    else target = delta > 0 ? lastIndexRef.current : lastIndexRef.current - 1
    if (target < 0 || target >= list.length) {
      if (!wrap) return null
      target = (target + list.length) % list.length
    }
    return list[target]
  }, [])

  useImperativeHandle(ref, () => ({ neighbor, items: () => itemsRef.current }), [neighbor])

  const step = (delta: 1 | -1) => {
    const track = neighbor(delta, true)
    if (track) props.onPlay(track)
  }

  const addPlaylist = useCallback(
    async (raw: string) => {
      const playlistId = parsePlaylistId(raw)
      if (!playlistId) return false
      setMessage(null)
      setBusy(true)
      try {
        const result = await api.playlistItems(raw)
        if (!result || !result.items || result.items.length === 0) {
          return false
        }
        const known = new Set(itemsRef.current.map((item) => item.videoId))
        const fresh = result.items
          .filter((item) => !known.has(item.videoId))
          .map((item) =>
            makeTrack(item.videoId, {
              title: item.title,
              authorName: item.authorName,
              thumbnailUrl: item.thumbnailUrl,
            }),
          )
        if (fresh.length === 0) {
          setMessage('All videos from this playlist are already in the queue.')
          return true
        }
        setItems((prev) => [...prev, ...fresh])
        setInput('')
        return true
      } catch (error) {
        return false
      } finally {
        setBusy(false)
      }
    },
    [],
  )

  const addVideo = useCallback(async (raw: string) => {
    const videoId = parseVideoId(raw)
    if (!videoId) return false
    setMessage(null)
    setBusy(true)
    const track = makeTrack(videoId)
    try {
      const meta = await api.videoMeta(watchUrl(videoId))
      if (meta) {
        track.title = meta.title || track.title
        track.authorName = meta.authorName || ''
        track.thumbnailUrl = meta.thumbnailUrl || track.thumbnailUrl
      }
    } catch {
      /* use fallback title */
    } finally {
      setBusy(false)
    }
    setItems((prev) => [...prev, track])
    setInput('')
    return true
  }, [])

  // Smart URL processor: Handles single videos, playlists, and watch?v=...&list=... links
  const submit = useCallback(
    async (raw?: string) => {
      const value = (raw ?? input).trim()
      if (!value) return
      setMessage(null)

      // 1. If it has a video id, prioritize adding the single video immediately
      //    (especially for URLs like watch?v=ABC&list=RD...)
      const videoId = parseVideoId(value)
      const isPurePlaylist = value.includes('/playlist') || (parsePlaylistId(value) && !videoId)

      if (isPurePlaylist) {
        const ok = await addPlaylist(value)
        if (!ok) {
          // If playlist fails, check if single video can be extracted
          if (videoId) {
            await addVideo(value)
          } else {
            setMessage('Could not load YouTube playlist.')
          }
        }
        return
      }

      if (videoId) {
        await addVideo(value)
        return
      }

      if (parsePlaylistId(value)) {
        const ok = await addPlaylist(value)
        if (!ok) setMessage('Could not load YouTube playlist.')
        return
      }

      setMessage('Paste a YouTube video or playlist URL.')
    },
    [addPlaylist, addVideo, input],
  )

  // Direct paste handler: automatically triggers addition without having to click Add
  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const raw = event.clipboardData.getData('text/plain').trim()
    if (raw && (parseVideoId(raw) || parsePlaylistId(raw))) {
      event.preventDefault()
      setInput('')
      void submit(raw)
    }
  }

  const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= items.length) return
    const next = items.slice()
    ;[next[index], next[target]] = [next[target], next[index]]
    setItems(next)
  }

  const remove = (index: number) => {
    setItems((prev) => prev.filter((_, position) => position !== index))
  }

  const setStart = (index: number, seconds: number) => {
    setItems((prev) => prev.map((item, position) => (position === index ? { ...item, startSeconds: seconds } : item)))
  }

  const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault()
    const node = listRef.current
    if (!node) return
    dragRef.current = { startY: event.clientY, startHeight: node.getBoundingClientRect().height }

    const onMove = (moveEvent: PointerEvent) => {
      const state = dragRef.current
      if (!state) return
      const next = clampHeight(state.startHeight + (moveEvent.clientY - state.startY))
      setHeight(next)
      try {
        localStorage.setItem(HEIGHT_KEY, String(next))
      } catch {
        /* storage blocked */
      }
    }
    const onUp = () => {
      dragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const resetHeight = () => {
    setHeight(null)
    try {
      localStorage.removeItem(HEIGHT_KEY)
    } catch {
      /* storage blocked */
    }
  }

  return (
    <div
      ref={listRef}
      className="flex h-[clamp(15rem,42vh,30rem)] min-h-[13rem] flex-col"
      style={height !== null ? { height } : undefined}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-cyan-950/70 bg-slate-900/60 p-2 sm:p-3 shadow-lg">
        <div className="mb-1 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[10px] font-bold tracking-[0.3em] text-cyan-400 sm:text-xs">OCEAN PLAYLIST</h2>
            <span className="rounded bg-slate-950 px-1.5 py-0.2 font-mono text-[8px] text-cyan-300/80 border border-cyan-900/50">
              SQLite Saved ({items.length})
            </span>
          </div>
          <span className="flex items-center gap-1.5 rounded-md border border-dashed border-cyan-500/40 bg-cyan-950/40 px-2 py-0.5 text-[10px] leading-tight text-cyan-200">
            <svg className="h-3.5 w-3.5 shrink-0 text-cyan-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 3v6M9 6l3-3 3 3M7 14h10M12 21v-6M9 18l3 3 3-3" />
            </svg>
            Press ▶ on a row, or drag it onto the deck
          </span>
        </div>

        <div className="mb-1.5 flex shrink-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => props.onPlay(items[0])}
            title="Play the whole playlist from the first track"
            className="rounded-lg bg-gradient-to-r from-sky-600 to-cyan-600 px-3 py-1 text-[11px] font-bold text-white shadow-md transition hover:from-sky-500 hover:to-cyan-500 disabled:opacity-40"
          >
            ▶ Play all
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => step(-1)}
            title="Previous track"
            aria-label="Previous track"
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-cyan-500 hover:text-cyan-200 disabled:opacity-40"
          >
            ⏮
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => step(1)}
            title="Next track"
            aria-label="Next track"
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-cyan-500 hover:text-cyan-200 disabled:opacity-40"
          >
            ⏭
          </button>
          <button
            type="button"
            aria-pressed={props.repeat}
            onClick={() => props.onRepeatChange(!props.repeat)}
            title="When the last track ends, start again from the first"
            className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
              props.repeat
                ? 'border-cyan-300 bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.5)]'
                : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-cyan-500 hover:text-cyan-200'
            }`}
          >
            Repeat {props.repeat ? 'on' : 'off'}
          </button>
          <span className="text-[10px] text-slate-500">
            {currentIndex >= 0
              ? `Track ${currentIndex + 1} of ${items.length} · continues automatically`
              : 'The next track starts automatically when one ends'}
          </span>
        </div>

        <div className="mb-1.5 flex shrink-0 gap-2">
          <input
            type="text"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onPaste={handlePaste}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !busy) void submit()
            }}
            placeholder="Paste a YouTube URL or playlist (auto-adds on paste)"
            disabled={busy}
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
          />
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy}
            className="shrink-0 rounded-lg bg-gradient-to-r from-sky-600 to-cyan-600 px-4 py-2 text-sm font-semibold text-white shadow-md hover:from-sky-500 hover:to-cyan-500 disabled:opacity-50"
          >
            {busy ? '…' : 'Add'}
          </button>
        </div>

        {message ? <p className="mb-1 shrink-0 text-[10px] text-rose-400">{message}</p> : null}

        <ul className="scroll-thin flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-0.5">
          {items.length === 0 ? (
            <li className="rounded-lg border border-dashed border-cyan-950/80 bg-slate-950/40 py-5 text-center text-[10px] text-slate-500">
              Playlist empty: paste a song or playlist link above to save into SQLite.
            </li>
          ) : (
            items.map((item, index) => (
              <PlaylistRow
                key={item.id}
                item={item}
                index={index}
                total={items.length}
                onMove={move}
                onRemove={remove}
                onStart={setStart}
                current={item.id === props.currentId}
                playing={props.playing}
                onPlay={props.onPlay}
              />
            ))
          )}
        </ul>
      </div>

      <button
        type="button"
        role="separator"
        aria-orientation="horizontal"
        aria-valuemin={MIN_HEIGHT}
        aria-valuemax={MAX_HEIGHT}
        aria-valuenow={height ?? undefined}
        aria-label="Drag down to grow playlist, drag up to shrink"
        title="Drag to resize playlist. Double-click to reset."
        onPointerDown={startResize}
        onDoubleClick={resetHeight}
        className="mx-auto mt-1 flex h-4 w-14 shrink-0 cursor-ns-resize touch-none items-center justify-center gap-0.5 rounded-full border border-cyan-900/60 bg-slate-900/90 px-2 shadow-[0_2px_10px_rgba(0,0,0,0.5)] transition hover:border-cyan-400/80 hover:bg-slate-800"
      >
        <span className="block h-0.5 w-5 rounded-full bg-cyan-500/60" aria-hidden />
        <span className="block h-0.5 w-5 rounded-full bg-cyan-500/60" aria-hidden />
      </button>
    </div>
  )
})

function PlaylistRow(props: {
  item: Track
  index: number
  total: number
  onMove: (index: number, delta: number) => void
  onRemove: (index: number) => void
  onStart: (index: number, seconds: number) => void
  current: boolean
  playing: boolean
  onPlay: (track: Track) => void
}) {
  const { item, index } = props
  return (
    <li
      draggable
      title="Drag onto the deck"
      aria-current={props.current ? 'true' : undefined}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'copyMove'
        event.dataTransfer.setData('application/x-djx-track', JSON.stringify(item))
        event.dataTransfer.setData('text/uri-list', item.videoId ? watchUrl(item.videoId) : '')
      }}
      className={`flex cursor-grab gap-1.5 rounded-lg border p-1.5 text-slate-300 shadow-md active:cursor-grabbing sm:gap-2 ${
        props.current
          ? 'border-cyan-400 bg-cyan-950/50 ring-1 ring-cyan-400/40 shadow-[0_0_14px_rgba(34,211,238,0.25)]'
          : 'border-cyan-950/80 bg-slate-950/90 ring-1 ring-cyan-500/10'
      }`}
    >
      <div className="flex shrink-0 flex-col items-center justify-center gap-0.5 px-0.5 text-cyan-600/70" aria-hidden>
        <svg width="14" height="18" viewBox="0 0 14 18" fill="currentColor">
          <circle cx="4" cy="4" r="1.6" />
          <circle cx="10" cy="4" r="1.6" />
          <circle cx="4" cy="9" r="1.6" />
          <circle cx="10" cy="9" r="1.6" />
          <circle cx="4" cy="14" r="1.6" />
          <circle cx="10" cy="14" r="1.6" />
        </svg>
      </div>

      <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded-md bg-black ring-1 ring-cyan-900/40 sm:h-11 sm:w-[4.5rem] lg:h-12 lg:w-[5.25rem]">
        <img src={item.thumbnailUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-start gap-1.5">
          <span className="mt-0.5 shrink-0 text-[10px] tabular-nums text-cyan-500/70 font-mono">{index + 1}.</span>
          {props.current ? (
            <span className="mt-0.5 shrink-0 rounded bg-cyan-400 px-1 text-[8px] font-black uppercase tracking-wider text-slate-950">
              {props.playing ? 'Playing' : 'On deck'}
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <p className="line-clamp-1 text-[11px] font-medium leading-tight text-slate-100 sm:text-xs lg:text-sm">{item.title}</p>
            {item.authorName ? <p className="truncate text-[10px] text-cyan-400/80">{item.authorName}</p> : null}
            <p className="hidden truncate font-mono text-[9px] text-slate-500 sm:block">
              {item.videoId ? watchUrl(item.videoId) : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StartField
            seconds={item.startSeconds}
            onCommit={(seconds) => props.onStart(index, seconds)}
          />
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-0.5">
        <button
          type="button"
          title="Play this track; the playlist continues from here"
          aria-label={`Play ${item.title}`}
          onClick={() => props.onPlay(item)}
          className="flex-1 rounded border border-sky-600/80 bg-sky-950/60 px-1.5 text-[10px] font-bold text-sky-200 hover:bg-sky-900/80 hover:border-sky-400 transition"
        >
          ▶
        </button>
        <button
          type="button"
          title="Move up"
          onClick={() => props.onMove(index, -1)}
          disabled={index === 0}
          className="rounded border border-slate-700 bg-slate-900 px-1.5 text-[9px] text-slate-400 hover:bg-slate-800 disabled:opacity-30"
        >
          ↑
        </button>
        <button
          type="button"
          title="Move down"
          onClick={() => props.onMove(index, 1)}
          disabled={index === props.total - 1}
          className="rounded border border-slate-700 bg-slate-900 px-1.5 text-[9px] text-slate-400 hover:bg-slate-800 disabled:opacity-30"
        >
          ↓
        </button>
        <button
          type="button"
          title="Remove"
          onClick={() => props.onRemove(index)}
          className="rounded border border-slate-700 bg-slate-900 px-1.5 text-[9px] text-rose-400 hover:bg-rose-950/60"
        >
          ×
        </button>
      </div>
    </li>
  )
}

function StartField(props: { seconds: number; onCommit: (seconds: number) => void }) {
  const [text, setText] = useState(() => formatLongClock(props.seconds))

  useEffect(() => {
    setText(formatLongClock(props.seconds))
  }, [props.seconds])

  return (
    <label className="flex max-w-[9rem] shrink-0 items-center gap-1">
      <span className="text-[8px] uppercase tracking-wide text-cyan-500/70 font-semibold">Start</span>
      <input
        type="text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const parsed = parseClock(text)
          if (parsed !== null) {
            props.onCommit(parsed)
            setText(formatLongClock(parsed))
            return
          }
          setText(formatLongClock(props.seconds))
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        }}
        placeholder="0:00"
        className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
      />
    </label>
  )
}