// VirtualDJ effects engine using Web Audio API nodes:
// 1. Filter (High-Pass / Low-Pass Resonance)
// 2. Flanger (Modulated Comb Delay via LFO)
// 3. Echo / Delay (Feedback comb echo)
// 4. Reverb (Synthesized algorithmic impulse response)
// 5. Beat Grid Stutter / Roll / Loop Slicer
// 6. Brake (Vinyl stop pitch spin-down)

export type VDJEffectType = 'none' | 'filter' | 'flanger' | 'echo' | 'reverb' | 'beatgrid' | 'brake'

export type EffectParam = {
  name: string
  label: string
  min: number
  max: number
  step: number
  default: number
}

export type VDJEffectDef = {
  id: VDJEffectType
  name: string
  description: string
  color: string
  params: EffectParam[]
}

export const VDJ_EFFECTS: VDJEffectDef[] = [
  {
    id: 'filter',
    name: 'Color Filter',
    description: 'VirtualDJ Dual LP/HP Filter with resonance sweep',
    color: '#06b6d4', // Cyan
    params: [
      { name: 'cutoff', label: 'LP / HP Sweep', min: -1, max: 1, step: 0.01, default: 0 },
      { name: 'resonance', label: 'Resonance (Q)', min: 0.5, max: 8, step: 0.1, default: 2.5 },
    ],
  },
  {
    id: 'flanger',
    name: 'Flanger',
    description: 'Classic VirtualDJ Jet Flanger effect with sweeping feedback',
    color: '#38bdf8', // Sky
    params: [
      { name: 'speed', label: 'LFO Speed (Hz)', min: 0.1, max: 4, step: 0.05, default: 0.4 },
      { name: 'depth', label: 'Depth (ms)', min: 1, max: 10, step: 0.5, default: 4 },
      { name: 'feedback', label: 'Feedback (%)', min: 0, max: 90, step: 1, default: 65 },
    ],
  },
  {
    id: 'echo',
    name: 'Beat Echo',
    description: 'Tempo-synced delay with tape warmth & feedback',
    color: '#2dd4bf', // Teal
    params: [
      { name: 'time', label: 'Delay Time (s)', min: 0.1, max: 1.0, step: 0.05, default: 0.35 },
      { name: 'feedback', label: 'Feedback (%)', min: 10, max: 85, step: 1, default: 55 },
      { name: 'mix', label: 'Wet Mix (%)', min: 0, max: 100, step: 1, default: 50 },
    ],
  },
  {
    id: 'reverb',
    name: 'Club Reverb',
    description: 'VirtualDJ Arena/Club room acoustics simulator',
    color: '#818cf8', // Indigo
    params: [
      { name: 'decay', label: 'Decay (s)', min: 0.5, max: 4.5, step: 0.1, default: 2.2 },
      { name: 'mix', label: 'Wet Mix (%)', min: 0, max: 100, step: 1, default: 45 },
    ],
  },
  {
    id: 'beatgrid',
    name: 'Beat Grid / Roll',
    description: 'Stutter slicer loop repeater (1/2, 1/4, 1/8 beat)',
    color: '#f59e0b', // Amber
    params: [
      { name: 'division', label: 'Division (ms)', min: 40, max: 500, step: 10, default: 125 },
      { name: 'mix', label: 'Wet Mix (%)', min: 0, max: 100, step: 1, default: 75 },
    ],
  },
  {
    id: 'brake',
    name: 'Turntable Brake',
    description: 'VirtualDJ vinyl motor stop simulation with pitch droop',
    color: '#f43f5e', // Rose
    params: [
      { name: 'speed', label: 'Brake Speed (s)', min: 0.5, max: 3.5, step: 0.1, default: 1.5 },
    ],
  },
]

// Audio context singleton for web effects synthesis
let audioCtx: AudioContext | null = null

export function getAudioContext(): AudioContext {
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    audioCtx = new Ctx()
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume()
  }
  return audioCtx
}

/**
 * Synthesizes an impulse response buffer for realistic club reverb
 */
export function createReverbImpulse(ctx: AudioContext, decaySeconds = 2.0): AudioBuffer {
  const rate = ctx.sampleRate
  const length = Math.floor(rate * decaySeconds)
  const impulse = ctx.createBuffer(2, length, rate)
  const left = impulse.getChannelData(0)
  const right = impulse.getChannelData(1)

  for (let i = 0; i < length; i++) {
    const n = length - i
    const decay = Math.pow(n / length, 2.5)
    left[i] = (Math.random() * 2 - 1) * decay
    right[i] = (Math.random() * 2 - 1) * decay
  }
  return impulse
}