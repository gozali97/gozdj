import { useState } from 'react'
import { VDJ_EFFECTS, type VDJEffectType } from '../lib/effects'

type EffectsRackProps = {
  slot: 'A' | 'B'
  activeEffect: VDJEffectType
  onSelectEffect: (type: VDJEffectType) => void
  onToggleActive: () => void
  isActive: boolean
  params: Record<string, number>
  onParamChange: (param: string, value: number) => void
}

export function EffectsRack({
  slot,
  activeEffect,
  onSelectEffect,
  onToggleActive,
  isActive,
  params,
  onParamChange,
}: EffectsRackProps) {
  const currentDef = VDJ_EFFECTS.find((e) => e.id === activeEffect) || VDJ_EFFECTS[0]
  const [collapsed, setCollapsed] = useState(false)

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-cyan-950/70 bg-slate-950/80 p-2 shadow-inner">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] font-black uppercase tracking-[0.2em] text-cyan-400">
            FX UNIT · DECK {slot}
          </span>
          <button
            type="button"
            onClick={onToggleActive}
            className={`rounded px-2 py-0.5 text-[9px] font-black uppercase tracking-wider transition ${
              isActive
                ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.7)] animate-pulse'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:border-cyan-500'
            }`}
          >
            {isActive ? 'ON' : 'OFF'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="text-[9px] text-slate-500 hover:text-cyan-300 uppercase tracking-wider font-mono"
        >
          {collapsed ? '+ EXPAND' : '– HIDE'}
        </button>
      </div>

      {!collapsed && (
        <>
          <div className="flex flex-wrap gap-1">
            {VDJ_EFFECTS.map((fx) => {
              const selected = activeEffect === fx.id
              return (
                <button
                  key={fx.id}
                  type="button"
                  onClick={() => onSelectEffect(fx.id)}
                  className={`rounded border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider transition ${
                    selected
                      ? 'border-cyan-400 bg-cyan-950/80 text-cyan-200 shadow-[0_0_8px_rgba(34,211,238,0.3)]'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {fx.name}
                </button>
              )
            })}
          </div>

          <div className="flex flex-col gap-1 rounded bg-slate-900/50 p-1.5 border border-cyan-950/40">
            <p className="text-[8px] text-cyan-400/70 font-mono leading-tight">
              {currentDef.description}
            </p>
            <div className="grid grid-cols-2 gap-2 mt-0.5">
              {currentDef.params.map((p) => {
                const val = params[p.name] ?? p.default
                return (
                  <div key={p.name} className="flex flex-col gap-0.5">
                    <div className="flex justify-between text-[8px] text-slate-400 font-mono">
                      <span>{p.label}</span>
                      <span className="text-cyan-300 font-bold">{val}</span>
                    </div>
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={val}
                      onChange={(e) => onParamChange(p.name, Number(e.target.value))}
                      className="accent-cyan-400 h-3 cursor-pointer"
                    />
                  </div>
                )
              })}
            </div>
          </div>
        </>
      )}
    </div>
  )
}