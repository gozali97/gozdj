import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'

export type CrossfaderHandle = {
  mixTo: (position: number, seconds: number) => Promise<void>
  cancel: () => void
  isRunning: () => boolean
}

type CrossfaderProps = {
  value: number
  onChange: (value: number) => void
  onMixStart?: (target: number) => void
  durationSec: number
  onDurationChange: (seconds: number) => void
  children?: React.ReactNode
}

const DURATIONS = [4, 8, 16]

export const Crossfader = forwardRef<CrossfaderHandle, CrossfaderProps>(function Crossfader(props, ref) {
  const [running, setRunning] = useState(false)
  const valueRef = useRef(props.value)
  const rafRef = useRef<number | null>(null)
  const rejectRef = useRef<((err: Error) => void) | null>(null)

  useEffect(() => {
    valueRef.current = props.value
  }, [props.value])

  const cancel = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    setRunning(false)
    const reject = rejectRef.current
    rejectRef.current = null
    if (reject) reject(new Error('crossfade cancelled'))
  }, [])

  useEffect(() => () => cancel(), [cancel])

  const mixTo = useCallback(
    (target: number, seconds: number) =>
      new Promise<void>((resolve, reject) => {
        cancel()
        rejectRef.current = reject
        const from = valueRef.current
        const startedAt = performance.now()
        const totalMs = Math.max(100, seconds * 1000)
        setRunning(true)

        const step = (now: number) => {
          const progress = Math.min(1, (now - startedAt) / totalMs)
          const next = from + (target - from) * progress
          valueRef.current = next
          props.onChange(next)
          if (progress < 1) {
            rafRef.current = requestAnimationFrame(step)
            return
          }
          rafRef.current = null
          rejectRef.current = null
          setRunning(false)
          resolve()
        }
        rafRef.current = requestAnimationFrame(step)
      }),
    [cancel, props],
  )

  useImperativeHandle(ref, () => ({ mixTo, cancel, isRunning: () => running }), [cancel, mixTo, running])

  const startAutoMix = () => {
    if (running) {
      cancel()
      return
    }
    const target = props.value < 0.5 ? 1 : 0
    props.onMixStart?.(target)
    void mixTo(target, props.durationSec).catch(() => undefined)
  }

  return (
    <div className="flex h-full w-full min-h-0 flex-col gap-2 rounded-xl border border-zinc-800 bg-gradient-to-b from-zinc-900/80 to-zinc-950/90 p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      <p className="shrink-0 text-center text-[10px] font-semibold uppercase tracking-[0.35em] text-zinc-500">Crossfade</p>

      <div className="flex shrink-0 items-center gap-2">
        <span className="w-6 shrink-0 text-center text-xs font-black tracking-[0.28em] text-fuchsia-400">A</span>
        <div className="min-w-0 flex-1 py-1">
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={props.value}
            onChange={(event) => {
              if (running) cancel()
              const next = Number(event.target.value)
              valueRef.current = next
              props.onChange(next)
            }}
            aria-label="crossfader"
            className="crossfader-mixer h-8 w-full"
          />
        </div>
        <span className="w-6 shrink-0 text-center text-xs font-black tracking-[0.28em] text-cyan-400">B</span>
      </div>

      <button
        type="button"
        onClick={startAutoMix}
        className={`shrink-0 rounded-2xl border-x border-t px-4 py-2.5 text-sm font-black uppercase tracking-[0.12em] transition ${
          running
            ? 'border-b-[6px] border-b-rose-950 border-t-rose-200/30 border-x-rose-500/50 bg-gradient-to-b from-rose-500 to-rose-900 text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.2),0_0_28px_rgba(244,63,94,0.55)]'
            : 'border-b-[6px] border-b-zinc-950 border-t-white/15 border-x-zinc-500/40 bg-gradient-to-b from-zinc-500 via-zinc-800 to-zinc-950 text-zinc-100 shadow-[inset_0_2px_0_rgba(255,255,255,0.12),0_5px_0_#0a0a0a,0_0_26px_rgba(139,92,246,0.4)] hover:brightness-105'
        }`}
      >
        <span className="flex items-center justify-center gap-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              running ? 'bg-rose-200 shadow-[0_0_10px_#fda4af]' : 'bg-violet-300 shadow-[0_0_10px_#a78bfa]'
            }`}
            aria-hidden
          />
          {running ? 'Cancel' : 'Auto mix'}
        </span>
      </button>

      <div className="flex min-h-0 min-w-0 shrink-0 flex-col gap-3 sm:flex-row sm:items-end sm:gap-3">
        <div className="flex shrink-0 flex-col gap-1.5 sm:max-w-[9rem]">
          <span className="text-[10px] uppercase tracking-[0.25em] text-zinc-600">blend</span>
          <div className="flex flex-wrap gap-1.5 sm:gap-2">
            {DURATIONS.map((duration) => (
              <button
                key={duration}
                type="button"
                onClick={() => props.onDurationChange(duration)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition sm:px-3 sm:py-1.5 sm:text-xs ${
                  props.durationSec === duration
                    ? 'border-white bg-white text-zinc-900 shadow-lg'
                    : 'border-zinc-700 bg-zinc-900/80 text-zinc-400 hover:border-zinc-500 hover:text-zinc-100'
                }`}
              >
                {duration}s
              </button>
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1">{props.children}</div>
      </div>
    </div>
  )
})