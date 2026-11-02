import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BUILTIN_PADS,
  PAD_EMOJIS,
  addCustomSound,
  deleteCustomSound,
  layoutPads,
  listCustomSounds,
  moveKey,
  readOrder,
  updateCustomSound,
  writeOrder,
  type CustomSound,
  type SoundPad,
} from '../lib/soundboard'

// AudioContext-based soundboard player with HTMLAudioElement fallback
// This guarantees instant playback even in strict webview environments
function usePadAudio() {
  const customRef = useRef(new Map<string, HTMLAudioElement>())
  const blobsRef = useRef<string[]>([])
  const audioCtxRef = useRef<AudioContext | null>(null)
  const bufferCache = useRef(new Map<string, AudioBuffer>())

  // Ensure AudioContext is ready on any user interaction
  const getContext = () => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      audioCtxRef.current = new Ctx()
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume()
    }
    return audioCtxRef.current
  }

  // Pre-fetch and decode built-in audio into Web Audio API buffers for zero-latency playback
  useEffect(() => {
    const ctx = getContext()
    BUILTIN_PADS.forEach((pad) => {
      fetch(pad.src)
        .then((res) => res.arrayBuffer())
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => {
          bufferCache.current.set(pad.id, decoded)
        })
        .catch(() => {
          /* Fallback will play directly */
        })
    })

    const custom = customRef.current
    const blobs = blobsRef.current
    return () => {
      for (const audio of custom.values()) {
        audio.pause()
        audio.src = ''
      }
      custom.clear()
      blobs.forEach((url) => URL.revokeObjectURL(url))
      blobs.length = 0
    }
  }, [])

  return useCallback((pad: SoundPad) => {
    try {
      const ctx = getContext()

      // 1. Try Web Audio buffer source (instant, zero delay, works in Wails webview)
      if (pad.kind === 'builtin') {
        const cached = bufferCache.current.get(BUILTIN_PADS[pad.index]?.id)
        if (cached) {
          const srcNode = ctx.createBufferSource()
          srcNode.buffer = cached
          srcNode.connect(ctx.destination)
          srcNode.start(0)
          return
        }

        // Fallback: new Audio() element with explicit play
        const audio = new Audio(BUILTIN_PADS[pad.index].src)
        audio.currentTime = 0
        void audio.play().catch(() => undefined)
        return
      }

      // 2. Custom uploaded sounds
      if (pad.sound) {
        let audio = customRef.current.get(pad.sound.id)
        if (!audio) {
          const url = URL.createObjectURL(pad.sound.blob)
          blobsRef.current.push(url)
          audio = new Audio(url)
          customRef.current.set(pad.sound.id, audio)
        }
        audio.currentTime = 0
        void audio.play().catch(() => undefined)
      }
    } catch (err) {
      // Last-ditch HTML5 Audio fallback
      if (pad.kind === 'builtin') {
        const audio = new Audio(BUILTIN_PADS[pad.index].src)
        audio.currentTime = 0
        void audio.play().catch(() => undefined)
      }
    }
  }, [])
}

export function Soundboard() {
  const playPad = usePadAudio()
  const [customs, setCustoms] = useState<CustomSound[]>([])
  const [order, setOrder] = useState<string[]>(readOrder)
  const [open, setOpen] = useState(false)
  const [activePadKey, setActivePadKey] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const rows = await listCustomSounds().catch(() => [])
    setCustoms(rows)
    setOrder(readOrder())
  }, [])

  useEffect(() => {
    let cancelled = false
    listCustomSounds()
      .then((rows) => {
        if (cancelled) return
        setCustoms(rows)
        setOrder(readOrder())
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const pads = layoutPads(customs, order).slice(0, BUILTIN_PADS.length)

  const handlePadPress = (pad: SoundPad) => {
    playPad(pad)
    setActivePadKey(pad.key)
    setTimeout(() => setActivePadKey(null), 150)
  }

  return (
    <div className="flex min-h-0 min-w-0 shrink-0 flex-col gap-1.5">
      <p className="text-center text-[9px] font-semibold uppercase tracking-[0.28em] text-cyan-400/80 sm:text-left">
        Soundboard
      </p>
      <div className="grid grid-cols-3 gap-1.5 md:grid-cols-6 md:gap-2">
        {pads.map((pad) => {
          const custom = pad.kind === 'custom'
          const label = custom ? pad.sound?.name ?? 'Pad' : BUILTIN_PADS[pad.index].label
          const isPressed = activePadKey === pad.key
          return (
            <button
              key={pad.key}
              type="button"
              onClick={() => handlePadPress(pad)}
              title={label}
              aria-label={label}
              className={`font-emoji flex min-h-[2.75rem] flex-col items-center justify-center rounded-lg border bg-gradient-to-b to-slate-950 px-1 py-1.5 text-center transition active:translate-y-px active:brightness-125 sm:min-h-[3rem] ${
                isPressed ? 'scale-95 brightness-150 ring-2 ring-cyan-400' : ''
              } ${
                custom
                  ? 'border-sky-500/40 from-slate-900 hover:border-sky-300/60 shadow-[0_2px_8px_rgba(14,165,233,0.15)]'
                  : 'border-cyan-400/40 from-cyan-950/80 shadow-[inset_0_1px_0_rgba(56,189,248,0.2),0_4px_14px_rgba(6,182,212,0.25)] hover:border-cyan-300 hover:shadow-[0_0_16px_rgba(34,211,238,0.4)]'
              }`}
            >
              <span className="text-lg leading-none sm:text-xl">{custom ? pad.sound?.emoji ?? '🎵' : BUILTIN_PADS[pad.index].emoji}</span>
              <span className="text-[7px] text-slate-400 font-mono mt-0.5 truncate max-w-full px-0.5">{label}</span>
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="More sounds"
          aria-label="Open full soundboard"
          className="font-emoji flex min-h-[2.75rem] flex-col items-center justify-center rounded-lg border border-sky-400/40 bg-gradient-to-b from-sky-950/80 to-slate-950 px-1 py-1.5 text-center transition hover:border-sky-300/70 hover:shadow-[0_0_14px_rgba(56,189,248,0.3)] active:translate-y-px sm:min-h-[3rem]"
        >
          <span className="text-lg leading-none sm:text-xl text-cyan-300">➕</span>
          <span className="text-[7px] text-cyan-400 font-mono mt-0.5">MORE</span>
        </button>
      </div>
      {open ? (
        <SoundboardModal
          customs={customs}
          order={order}
          playPad={playPad}
          onClose={() => {
            setOpen(false)
            void refresh()
          }}
          onOrder={(next) => {
            setOrder(next)
            writeOrder(next)
          }}
        />
      ) : null}
    </div>
  )
}

function SoundboardModal(props: {
  customs: CustomSound[]
  order: string[]
  playPad: (pad: SoundPad) => void
  onClose: () => void
  onOrder: (order: string[]) => void
}) {
  const pads = layoutPads(props.customs, props.order)
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState(PAD_EMOJIS[0])
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [dragKey, setDragKey] = useState<string | null>(null)
  const dragState = useRef<{ key: string; pointerId: number; startX: number; startY: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onClose()
      const num = Number(event.key)
      if (num >= 1 && num <= 9 && pads[num - 1]) {
        props.playPad(pads[num - 1])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props, pads])

  const upload = async () => {
    if (!file) return
    const result = await addCustomSound({ name, emoji, file })
    if ('error' in result) {
      setError(
        result.error === 'too_large'
          ? 'File is larger than 5 MB.'
          : result.error === 'too_many'
            ? 'You can add up to 24 custom pads.'
            : 'Choose an audio file.',
      )
      return
    }
    setName('')
    setFile(null)
    setError(null)
    props.onClose()
  }

  const reorder = (target: string) => {
    const keys = pads.map((pad) => pad.key)
    const next = moveKey(keys, dragState.current?.key ?? '', target)
    if (next !== keys) props.onOrder(next)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soundboard-title"
      onClick={props.onClose}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-2xl border border-cyan-900/60 bg-[#071326] p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 id="soundboard-title" className="text-lg font-bold text-sky-100">
              gozStudio Soundboard
            </h2>
            <p className="text-[11px] text-cyan-400/70">Drag to reorder pads · Press 1–9 on keyboard</p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="rounded-md px-2 py-1 text-sm text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            Close
          </button>
        </div>

        <div className="grid select-none grid-cols-3 gap-2 sm:grid-cols-5">
          {pads.map((pad, index) => {
            const custom = pad.kind === 'custom'
            const label = custom ? pad.sound?.name ?? 'Pad' : BUILTIN_PADS[pad.index].label
            const isDragging = dragKey === pad.key
            return (
              <div
                key={pad.key}
                data-pad-key={pad.key}
                onPointerDown={(event) => {
                  if (event.button !== 0) return
                  const target = event.target as HTMLElement
                  if (target.closest('input, [data-no-drag]')) return
                  dragState.current = {
                    key: pad.key,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    moved: false,
                  }
                }}
                onPointerMove={(event) => {
                  const state = dragState.current
                  if (!state || state.pointerId !== event.pointerId) return
                  if (!state.moved) {
                    if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 6) return
                    state.moved = true
                    setDragKey(state.key)
                  }
                  const over = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-pad-key]') as HTMLElement | null
                  const key = over?.dataset.padKey
                  if (key && key !== state.key) reorder(key)
                }}
                onPointerUp={(event) => {
                  const state = dragState.current
                  if (!state || state.pointerId !== event.pointerId) return
                  dragState.current = null
                  if (state.moved) {
                    suppressClick.current = true
                    window.setTimeout(() => {
                      suppressClick.current = false
                    }, 0)
                    setDragKey(null)
                  }
                }}
                onClickCapture={(event) => {
                  if (!suppressClick.current) return
                  suppressClick.current = false
                  event.preventDefault()
                  event.stopPropagation()
                }}
                className={`relative flex min-h-[4.5rem] cursor-grab flex-col items-center justify-center rounded-xl border transition-all ${
                  custom
                    ? 'border-sky-500/40 bg-slate-900 shadow-sm'
                    : 'border-cyan-400/40 bg-gradient-to-b from-cyan-950 to-slate-950 shadow-md'
                } ${isDragging ? 'cursor-grabbing opacity-60 ring-2 ring-cyan-400' : ''}`}
              >
                <span
                  data-drag-handle
                  aria-hidden
                  title="Drag to reorder"
                  className="absolute left-1 top-1 rounded px-1 text-xs leading-none text-cyan-600 hover:text-cyan-300"
                >
                  ⠿
                </span>
                <button
                  type="button"
                  onClick={() => props.playPad(pad)}
                  title={label}
                  aria-label={label}
                  className="font-emoji flex w-full flex-1 cursor-[inherit] flex-col items-center justify-center gap-1 px-2 py-2 text-3xl"
                >
                  {custom ? pad.sound?.emoji ?? '🎵' : BUILTIN_PADS[pad.index].emoji}
                  {custom ? (
                    renaming === pad.sound?.id ? (
                      <input
                        autoFocus
                        value={renameText}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setRenameText(event.target.value)}
                        onBlur={() => {
                          const sound = pad.sound
                          if (sound) void updateCustomSound(sound.id, { name: renameText }).then(() => props.onClose())
                          setRenaming(null)
                        }}
                        className="w-20 rounded border border-cyan-700 bg-slate-950 px-1 text-[10px] text-cyan-200"
                      />
                    ) : (
                      <span className="line-clamp-1 text-[10px] text-slate-300">{pad.sound?.name}</span>
                    )
                  ) : null}
                  <span className={`text-[10px] font-semibold ${custom ? 'text-slate-400' : 'uppercase tracking-wide text-cyan-200/90'}`}>
                    {index < 9 ? index + 1 : ''}
                  </span>
                </button>
                {custom ? (
                  <div data-no-drag className="flex w-full border-t border-slate-800 text-[9px]">
                    <button
                      type="button"
                      className="flex-1 py-1 text-cyan-400 hover:bg-slate-800"
                      onClick={() => {
                        setRenaming(pad.sound?.id ?? null)
                        setRenameText(pad.sound?.name ?? '')
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="flex-1 py-1 text-rose-400 hover:bg-slate-800"
                      onClick={() => {
                        if (pad.sound) void deleteCustomSound(pad.sound.id).then(() => props.onClose())
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>

        {props.customs.length === 0 ? (
          <p className="text-center text-xs text-slate-500">No custom pads yet. Upload an audio file to add one.</p>
        ) : null}

        <div className="rounded-xl border border-cyan-950/80 bg-slate-900/60 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">Upload custom sound</p>
          <p className="mb-2 text-[11px] text-slate-400">Audio files up to 5 MB. Stored only in this app.</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-slate-400">
              Pad name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Pad name"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </label>
            <input
              type="file"
              accept="audio/*"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="min-w-0 flex-1 text-xs text-slate-400 file:mr-2 file:rounded file:border-0 file:bg-slate-800 file:text-cyan-300 file:px-2 file:py-1 file:text-xs hover:file:bg-slate-700"
            />
            <button
              type="button"
              onClick={() => void upload()}
              disabled={!file}
              className="rounded-lg bg-gradient-to-r from-sky-500 to-cyan-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:from-sky-400 hover:to-cyan-400 disabled:opacity-40"
            >
              Add pad
            </button>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">Choose an emoji</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {PAD_EMOJIS.map((glyph) => (
              <button
                key={glyph}
                type="button"
                onClick={() => setEmoji(glyph)}
                className={`font-emoji h-8 w-8 rounded-md text-lg ${
                  emoji === glyph ? 'bg-cyan-500/30 ring-1 ring-cyan-400 shadow-md' : 'hover:bg-slate-800'
                }`}
              >
                {glyph}
              </button>
            ))}
          </div>
          {error ? <p className="mt-2 text-xs text-rose-400">{error}</p> : null}
        </div>
      </div>
    </div>
  )
}