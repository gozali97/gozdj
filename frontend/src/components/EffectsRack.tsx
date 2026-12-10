import { useCallback, useEffect, useRef, useState } from 'react'
import { api, onEvent, type FXView } from '../wails'

/**
 * Effects unit. The effects run next to the equalizer (PipeWire on Linux, Web Audio on Windows), so they act on the deck audio itself.
 * Several effects can be on at once; the knobs shown belong to the selected one.
 */
export function EffectsRack() {
  const [view, setView] = useState<FXView | null>(null)
  const [selected, setSelected] = useState('filter')
  const [collapsed, setCollapsed] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    api
      .fxState()
      .then(setView)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    refresh()
    return onEvent('eq:changed', refresh)
  }, [refresh])

  // Knob drags fire faster than the backend applies them: keep only the latest value per effect.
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

  if (!view) return null

  const broken = Boolean(view.error)
  const def = view.defs.find((d) => d.id === selected) ?? view.defs[0]
  const unit = view.units[def.id]
  const activeCount = view.defs.filter((d) => view.units[d.id]?.on).length

  const change = (id: string, on: boolean, params: Record<string, number>) => {
    setView((prev) => (prev ? { ...prev, units: { ...prev.units, [id]: { on, params } } } : prev))
    void send(id, () => api.setFx(id, on, params))
  }

  const allOff = () => {
    for (const d of view.defs) {
      const u = view.units[d.id]
      if (u?.on) change(d.id, false, u.params)
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-cyan-950/60 bg-slate-950/60 p-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold tracking-[0.25em] text-cyan-400">FX UNIT</span>
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
              activeCount > 0 ? 'bg-cyan-400 text-slate-950' : 'border border-slate-700 text-slate-500'
            }`}
          >
            {activeCount > 0 ? `${activeCount} ON` : 'ALL OFF'}
          </span>
          {activeCount > 0 ? (
            <button
              type="button"
              onClick={allOff}
              title="Switch every effect off"
              className="rounded border border-rose-900/60 bg-rose-950/40 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-rose-300 transition hover:bg-rose-900 hover:text-white"
            >
              Kill FX
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="font-mono text-[9px] text-slate-500 hover:text-cyan-300"
        >
          {collapsed ? '+ EXPAND' : '– HIDE'}
        </button>
      </div>

      {broken ? (
        <p className="text-[10px] leading-snug text-amber-200">
          Efek tidak aktif karena engine audio tidak berjalan (lihat pesan di panel Equalizer).
        </p>
      ) : null}

      {!collapsed && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {view.defs.map((fx) => {
              const on = Boolean(view.units[fx.id]?.on)
              const isSelected = def.id === fx.id
              return (
                <button
                  key={fx.id}
                  type="button"
                  onClick={() => setSelected(fx.id)}
                  aria-pressed={isSelected}
                  title={fx.description}
                  className={`flex items-center gap-1.5 rounded border px-2 py-1 text-[9px] font-bold uppercase tracking-wider transition ${
                    isSelected
                      ? 'border-cyan-400 bg-cyan-950/80 text-cyan-200 shadow-[0_0_8px_rgba(34,211,238,0.3)]'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <span
                    aria-hidden
                    className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-cyan-300 shadow-[0_0_6px_#22d3ee]' : 'bg-slate-700'}`}
                  />
                  {fx.name}
                </button>
              )
            })}
          </div>

          <div className="flex items-stretch gap-2 rounded border border-slate-800/80 bg-slate-900/50 p-2">
            <button
              type="button"
              disabled={broken}
              aria-pressed={unit.on}
              onClick={() => change(def.id, !unit.on, unit.params)}
              title={`Switch ${def.name} ${unit.on ? 'off' : 'on'}`}
              className={`flex w-14 shrink-0 flex-col items-center justify-center rounded-lg border-2 text-[10px] font-black tracking-wider transition disabled:opacity-40 ${
                unit.on
                  ? 'border-cyan-300 bg-cyan-400 text-slate-950 shadow-[0_0_14px_rgba(34,211,238,0.7)]'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-cyan-500 hover:text-cyan-200'
              }`}
            >
              {unit.on ? 'ON' : 'OFF'}
            </button>
            <div className="min-w-0 flex-1">
              <p className="mb-1.5 text-[9px] leading-snug text-slate-500">{def.description}</p>
              <div className="grid gap-x-3 gap-y-1.5 sm:grid-cols-2">
                {def.params.map((p) => {
                  const value = unit.params[p.name] ?? p.default
                  return (
                    <label key={p.name} className="flex flex-col gap-0.5 font-mono text-[9px] text-slate-400">
                      <span className="flex justify-between">
                        <span>{p.label}</span>
                        <span className="font-bold tabular-nums text-cyan-300">{value}</span>
                      </span>
                      <input
                        type="range"
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        value={value}
                        disabled={broken}
                        onChange={(e) => change(def.id, unit.on, { ...unit.params, [p.name]: Number(e.target.value) })}
                        onDoubleClick={() => change(def.id, unit.on, { ...unit.params, [p.name]: p.default })}
                        title="Double-click to reset"
                        className="h-4 w-full text-cyan-400"
                      />
                    </label>
                  )
                })}
              </div>
            </div>
          </div>
        </>
      )}

      {actionError ? (
        <p role="alert" className="text-[10px] text-rose-400">
          {actionError}
        </p>
      ) : null}
    </div>
  )
}
