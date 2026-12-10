import { useCallback, useEffect, useRef, useState } from 'react'
import { api, onEvent, type EQState } from '../wails'
import { drawSpectrum, VISUALIZER_NAMES } from '../lib/visualizer'

const fmtDb = (db: number) => `${db > 0 ? '+' : ''}${db}`
const fmtHz = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : `${hz}`)

/**
 * Visualizer and 10-band equalizer for everything gozStudio plays.
 * The audio is processed outside this page (PipeWire on Linux, the player frames on Windows); this panel only sets gains and draws the spectrum.
 */
export function SoundPanel() {
  const [state, setState] = useState<EQState | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [presetName, setPresetName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const refresh = useCallback(() => {
    api
      .eqState()
      .then(setState)
      .catch(() => setUnavailable(true))
  }, [])

  useEffect(() => {
    refresh()
    return onEvent('eq:changed', refresh)
  }, [refresh])

  useEffect(() => {
    if (!confirmDelete) return
    const timer = window.setTimeout(() => setConfirmDelete(false), 3000)
    return () => window.clearTimeout(timer)
  }, [confirmDelete])

  // Slider drags fire faster than the backend applies them: keep only the latest value per slider.
  const latestRef = useRef(new Map<string, () => Promise<unknown>>())
  const pumpingRef = useRef(false)
  const send = useCallback(async (key: string, call: () => Promise<unknown>) => {
    latestRef.current.set(key, call)
    if (pumpingRef.current) return
    pumpingRef.current = true
    while (latestRef.current.size) {
      const [nextKey, next] = [...latestRef.current][0]
      latestRef.current.delete(nextKey)
      try {
        await next()
        setActionError(null)
      } catch (err) {
        setActionError(String(err))
      }
    }
    pumpingRef.current = false
  }, [])

  const update = useCallback(async (call: () => Promise<EQState>) => {
    try {
      setState(await call())
      setActionError(null)
      return true
    } catch (err) {
      setActionError(String(err))
      refresh()
      return false
    }
  }, [refresh])

  if (!state) {
    return (
      <section className="flex min-h-[12rem] items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center text-[11px] text-slate-500">
        {unavailable ? 'Visualizer and equalizer need the desktop app.' : 'Starting equalizer…'}
      </section>
    )
  }

  const broken = Boolean(state.error)
  const isUserPreset = state.user.includes(state.preset)
  const setGain = (index: number, db: number) => {
    // index 0 is the preamp, 1..10 the bands
    setState((prev) =>
      prev
        ? {
            ...prev,
            preset: '',
            preamp: index === 0 ? db : prev.preamp,
            gains: prev.gains.map((g, i) => (i === index - 1 ? db : g)),
          }
        : prev,
    )
    void send(`gain ${index}`, () => (index === 0 ? api.setPreamp(db) : api.setBandGain(index - 1, db)))
  }

  const selectClass =
    'rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-cyan-100 focus:border-cyan-400 focus:outline-none'
  const buttonClass =
    'rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-300 transition hover:border-cyan-500 hover:text-cyan-200 disabled:pointer-events-none disabled:opacity-40'

  return (
    <section
      aria-label="Visualizer and equalizer"
      className="flex min-h-0 flex-col gap-2 rounded-xl border border-sky-400/60 bg-slate-900/60 p-2.5 shadow-[0_0_28px_rgba(56,189,248,0.18)]"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-bold tracking-[0.28em] text-slate-200">VISUALIZER</h2>
        <label className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-400">
          Model
          <select
            value={state.model}
            onChange={(event) => {
              const model = event.target.value
              setState({ ...state, model })
              void update(() => api.setVisualizerModel(model))
            }}
            className={selectClass}
          >
            {state.models.map((model) => (
              <option key={model} value={model}>
                {VISUALIZER_NAMES[model] ?? model}
              </option>
            ))}
          </select>
        </label>
      </div>

      <Spectrum model={state.model} />

      {broken ? (
        <p role="alert" className="rounded-lg border border-amber-700/60 bg-amber-950/50 px-2 py-1.5 text-[10px] leading-snug text-amber-200">
          Equalizer tidak aktif: {state.error}. Musik tetap diputar tanpa equalizer.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[11px] font-bold tracking-[0.28em] text-slate-200">EQUALIZER</h2>
          <button
            type="button"
            aria-pressed={state.enabled}
            disabled={broken}
            onClick={() => void update(() => api.setEqEnabled(!state.enabled))}
            title="Bypass the equalizer without interrupting the music"
            className={`rounded px-2 py-0.5 text-[9px] font-black tracking-wider transition disabled:opacity-40 ${
              state.enabled && !broken
                ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.6)]'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:border-cyan-500'
            }`}
          >
            {state.enabled ? 'ON' : 'OFF'}
          </button>
        </div>
        <label className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-400">
          Preset
          <select
            value={state.preset}
            disabled={broken}
            onChange={(event) => {
              setConfirmDelete(false)
              if (event.target.value) void update(() => api.applyPreset(event.target.value))
            }}
            className={selectClass}
          >
            <option value="">Custom</option>
            <optgroup label="Built-in">
              {state.builtin.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </optgroup>
            {state.user.length > 0 ? (
              <optgroup label="My presets">
                {state.user.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
      </div>

      <div className={`grid grid-cols-11 gap-0.5 rounded-lg border border-cyan-950/60 bg-slate-950/70 px-1 py-1.5 ${state.enabled && !broken ? '' : 'opacity-50'}`}>
        {[state.preamp, ...state.gains].map((db, index) => {
          const label = index === 0 ? 'Pre' : fmtHz(state.freqs[index - 1])
          const name = index === 0 ? 'Preamp' : `${fmtHz(state.freqs[index - 1])} Hz`
          return (
            <div key={index} className={`flex flex-col items-center gap-0.5 ${index === 0 ? 'border-r border-slate-800' : ''}`}>
              <output className="font-mono text-[8px] tabular-nums text-cyan-300">{fmtDb(db)}</output>
              <div className="relative h-[5.5rem] w-full">
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={db}
                  disabled={broken}
                  aria-label={name}
                  aria-valuetext={`${fmtDb(db)} dB`}
                  title={`${name}: ${fmtDb(db)} dB (double-click to reset)`}
                  onChange={(event) => setGain(index, Number(event.target.value))}
                  onDoubleClick={() => setGain(index, 0)}
                  className={`absolute left-1/2 top-1/2 h-5 w-[5.5rem] -translate-x-1/2 -translate-y-1/2 -rotate-90 ${
                    index === 0 ? 'text-amber-300' : 'text-cyan-400'
                  }`}
                />
              </div>
              <span className="font-mono text-[8px] font-bold text-slate-400">{label}</span>
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="text"
          value={presetName}
          maxLength={40}
          autoComplete="off"
          disabled={broken}
          onChange={(event) => setPresetName(event.target.value)}
          placeholder="Preset name"
          aria-label="Preset name"
          className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
        />
        <button
          type="button"
          disabled={broken || !presetName.trim()}
          onClick={async () => {
            if (await update(() => api.savePreset(presetName))) setPresetName('')
          }}
          className={buttonClass}
        >
          Save
        </button>
        <button
          type="button"
          disabled={broken || !isUserPreset || !presetName.trim()}
          onClick={async () => {
            if (await update(() => api.renamePreset(state.preset, presetName))) setPresetName('')
          }}
          className={buttonClass}
        >
          Rename
        </button>
        <button
          type="button"
          disabled={broken || !isUserPreset}
          onClick={() => {
            if (!confirmDelete) {
              setConfirmDelete(true)
              return
            }
            setConfirmDelete(false)
            void update(() => api.deletePreset(state.preset))
          }}
          className={`${buttonClass} ${confirmDelete ? 'border-rose-500 text-rose-300' : ''}`}
        >
          {confirmDelete ? 'Sure?' : 'Delete'}
        </button>
      </div>

      {actionError ? (
        <p role="alert" className="text-[10px] text-rose-400">
          {actionError}
        </p>
      ) : null}
    </section>
  )
}

/** Canvas that follows the "spectrum" events sent by the backend at 30 fps. */
function Spectrum({ model }: { model: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const modelRef = useRef(model)
  const scheduleRef = useRef<() => void>(() => undefined)
  modelRef.current = model

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    let target: number[] = []
    let shown: number[] = []
    let lastEvent = 0
    let lastDraw = 0
    let handle = 0

    const schedule = () => {
      if (!handle) handle = requestAnimationFrame(frame)
    }
    const frame = (now: number) => {
      handle = 0
      // Data arrives at 30 fps; drawing at the display rate would only double the CPU use.
      if (now - lastDraw < 30) return schedule()
      lastDraw = now
      // The recorder goes quiet when nothing plays: let the bars fall instead of freezing.
      if (performance.now() - lastEvent > 250) target = []
      if (target.length && shown.length !== target.length) shown = target.map(() => 0)
      shown = shown.map((v, i) => Math.max(target[i] ?? 0, v - 0.08))

      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawSpectrum(ctx, w, h, shown.length ? shown : new Array(96).fill(0), modelRef.current)
      if (shown.some((v) => v > 0)) schedule()
    }
    scheduleRef.current = schedule

    const off = onEvent<number[]>('spectrum', (bars) => {
      target = bars
      lastEvent = performance.now()
      schedule()
    })
    const observer = new ResizeObserver(schedule)
    observer.observe(canvas)
    schedule()
    return () => {
      off()
      observer.disconnect()
      if (handle) cancelAnimationFrame(handle)
    }
  }, [])

  useEffect(() => scheduleRef.current(), [model])

  return (
    <div className="relative min-h-[9rem] flex-1 overflow-hidden rounded-lg bg-slate-950 ring-1 ring-cyan-900/40">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Audio spectrum from 20 Hz to 20 kHz"
        className="absolute inset-0 h-full w-full"
      />
    </div>
  )
}
