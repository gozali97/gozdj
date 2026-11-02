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

type Engine = {
  play: (pad: SoundPad) => void
}

/** One Audio element per builtin, one per uploaded blob; both cached for the session. */
function usePadAudio() {
  const builtinRef = useRef<HTMLAudioElement[]>([])
  const customRef = useRef(new Map<string, HTMLAudioElement>())
  const blobsRef = useRef<string[]>([])

  useEffect(() => {
    const builtins = BUILTIN_PADS.map((pad) => {
      const audio = new Audio(pad.src)
      audio.preload = 'auto'
      return audio
    })
    builtinRef.current = builtins
    const custom = customRef.current
    const blobs = blobsRef.current
    return () => {
      builtins.forEach((audio) => {
        audio.pause()
        audio.src = ''
      })
      builtinRef.current = []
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
    let audio: HTMLAudioElement | undefined
    if (pad.kind === 'builtin') {
      audio = builtinRef.current[pad.index]
    } else if (pad.sound) {
      audio = customRef.current.get(pad.sound.id)
      if (!audio) {
        const url = URL.createObjectURL(pad.sound.blob)
        blobsRef.current.push(url)
        audio = new Audio(url)
        customRef.current.set(pad.sound.id, audio)
      }
    }
    if (!audio) return
    audio.currentTime = 0
    void audio.play().catch(() => undefined)
  }, [])
}

export function Soundboard() {
  const playPad = usePadAudio()
  const [customs, setCustoms] = useState<CustomSound[]>([])
  const [order, setOrder] = useState<string[]>(readOrder)
  const [open, setOpen] = useState(false)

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

  return (
    <div className="flex min-h-0 min-w-0 shrink-0 flex-col gap-1.5">
      <p className="text-center text-[9px] font-semibold uppercase tracking-[0.28em] text-zinc-500 sm:text-left">Soundboard</p>
      <div className="grid grid-cols-3 gap-1.5 md:grid-cols-6 md:gap-2">
        {pads.map((pad) => {
          const custom = pad.kind === 'custom'
          const label = custom ? pad.sound?.name ?? 'Pad' : BUILTIN_PADS[pad.index].label
          return (
            <button
              key={pad.key}
              type="button"
              onClick={() => playPad(pad)}
              title={label}
              aria-label={label}
              className={`font-emoji flex min-h-[2.75rem] flex-col items-center justify-center rounded-lg border bg-gradient-to-b to-zinc-950 px-1 py-1.5 text-center transition active:translate-y-px active:brightness-110 sm:min-h-[3rem] ${
                custom
                  ? 'border-fuchsia-400/30 from-zinc-900 hover:border-fuchsia-300/50'
                  : 'border-teal-400/35 from-teal-950/90 shadow-[inset_0_1px_0_rgba(45,212,191,0.12),0_4px_14px_rgba(13,148,136,0.18)] hover:border-teal-300/50'
              }`}
            >
              <span className="text-lg leading-none sm:text-xl">{custom ? pad.sound?.emoji ?? '🎵' : BUILTIN_PADS[pad.index].emoji}</span>
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="More sounds"
          aria-label="Open full soundboard"
          className="font-emoji flex min-h-[2.75rem] flex-col items-center justify-center rounded-lg border border-fuchsia-400/35 bg-gradient-to-b from-fuchsia-950/90 to-zinc-950 px-1 py-1.5 text-center transition hover:border-fuchsia-300/50 active:translate-y-px sm:min-h-[3rem]"
        >
          <span className="text-lg leading-none sm:text-xl">➕</span>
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
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soundboard-title"
      onClick={props.onClose}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 id="soundboard-title" className="text-lg font-bold text-zinc-50">
              Soundboard
            </h2>
            <p className="text-[11px] text-zinc-500">Drag to reorder</p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="rounded-md px-2 py-1 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-white"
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
                className={`relative flex min-h-[4.5rem] cursor-grab flex-col items-center justify-center rounded-xl border transition-[opacity,box-shadow] ${
                  custom ? 'border-fuchsia-400/30 bg-zinc-900' : 'border-teal-400/35 bg-gradient-to-b from-teal-950 to-zinc-950'
                } ${isDragging ? 'cursor-grabbing opacity-60 ring-2 ring-fuchsia-400' : ''}`}
              >
                <span
                  data-drag-handle
                  aria-hidden
                  title="Drag to reorder"
                  className="absolute left-1 top-1 rounded px-1 text-xs leading-none text-zinc-500 hover:text-zinc-300"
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
                        className="w-20 rounded border border-zinc-600 bg-zinc-950 px-1 text-[10px]"
                      />
                    ) : (
                      <span className="line-clamp-1 text-[10px] text-zinc-300">{pad.sound?.name}</span>
                    )
                  ) : null}
                  <span className={`text-[10px] font-semibold ${custom ? 'text-zinc-500' : 'uppercase tracking-wide text-teal-100/80'}`}>
                    {index < 9 ? index + 1 : ''}
                  </span>
                </button>
                {custom ? (
                  <div data-no-drag className="flex w-full border-t border-zinc-800 text-[9px]">
                    <button
                      type="button"
                      className="flex-1 py-1 text-zinc-400 hover:bg-zinc-800"
                      onClick={() => {
                        setRenaming(pad.sound?.id ?? null)
                        setRenameText(pad.sound?.name ?? '')
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="flex-1 py-1 text-rose-400 hover:bg-zinc-800"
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
          <p className="text-center text-xs text-zinc-500">No custom pads yet. Upload an audio file to add one.</p>
        ) : null}

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">Upload a sound</p>
          <p className="mb-2 text-[11px] text-zinc-500">Audio files up to 5 MB. Stored only in this app.</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-zinc-500">
              Pad name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Pad name"
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100"
              />
            </label>
            <input
              type="file"
              accept="audio/*"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="min-w-0 flex-1 text-xs text-zinc-400 file:mr-2 file:rounded file:border-0 file:bg-zinc-700 file:px-2 file:py-1 file:text-xs file:text-white"
            />
            <button
              type="button"
              onClick={() => void upload()}
              disabled={!file}
              className="rounded-lg bg-fuchsia-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-40"
            >
              Add pad
            </button>
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">Choose an emoji</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {PAD_EMOJIS.map((glyph) => (
              <button
                key={glyph}
                type="button"
                onClick={() => setEmoji(glyph)}
                className={`font-emoji h-8 w-8 rounded-md text-lg ${
                  emoji === glyph ? 'bg-fuchsia-600/40 ring-1 ring-fuchsia-400' : 'hover:bg-zinc-800'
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