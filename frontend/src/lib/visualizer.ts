// Spectrum drawing, ported from GoEqualizer and recoloured for the ocean theme.

export const VISUALIZER_NAMES: Record<string, string> = {
  bars: 'Bars',
  mirror: 'Mirror',
  led: 'LED',
  line: 'Line',
  circular: 'Circular',
  pulse: 'Pulse',
}

const AXIS = 16
const BACK = '#020617'
const DEEP = '#0c4a6e'
const MID = '#0ea5e9'
const HOT = '#a5f3fc'

// Quiet levels are deep blue, loud ones bright aqua.
function ramp(g: CanvasGradient) {
  g.addColorStop(0, DEEP)
  g.addColorStop(0.55, MID)
  g.addColorStop(1, HOT)
  return g
}

/** Draws one frame. bars are levels 0..1 on a log axis from 20 Hz to 20 kHz. */
export function drawSpectrum(c: CanvasRenderingContext2D, w: number, h: number, bars: number[], model: string) {
  c.fillStyle = BACK
  c.fillRect(0, 0, w, h)
  c.lineJoin = 'round'
  const n = bars.length
  if (n === 0) return

  if (model === 'circular') {
    const size = Math.min(w, h)
    const inner = size * 0.2
    const reach = size * 0.28
    c.strokeStyle = ramp(c.createRadialGradient(w / 2, h / 2, inner, w / 2, h / 2, inner + reach))
    c.lineWidth = Math.max(1, (2 * Math.PI * inner) / n - 1)
    c.beginPath()
    bars.forEach((v, i) => {
      const angle = (i / n) * 2 * Math.PI - Math.PI / 2
      const outer = inner + 1 + v * reach
      c.moveTo(w / 2 + Math.cos(angle) * inner, h / 2 + Math.sin(angle) * inner)
      c.lineTo(w / 2 + Math.cos(angle) * outer, h / 2 + Math.sin(angle) * outer)
    })
    c.stroke()
    return
  }

  if (model === 'pulse') {
    const size = Math.min(w, h)
    const cx = w / 2
    const cy = h / 2
    const half = 24
    const mean = (from: number, to: number) => {
      const part = bars.slice(Math.floor(from), Math.floor(to))
      return part.reduce((sum, v) => sum + v, 0) / part.length || 0
    }
    const disc = size * 0.2 * (1 + 0.12 * mean(0, n / 6)) // the disc beats with the bass
    const points: number[][] = []
    for (let k = 0; k < 2 * half; k++) {
      const j = k < half ? k : 2 * half - 1 - k // the left side mirrors the right; bass is at the top
      const angle = ((k + 0.5) / half) * Math.PI - Math.PI / 2
      const r = disc * 1.18 + mean((j * n) / half, ((j + 1) * n) / half) * size * 0.16
      points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r])
    }
    // Curving through the midpoints keeps the closed outline smooth.
    const mid = (k: number) => {
      const a = points[k % points.length]
      const b = points[(k + 1) % points.length]
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    }
    c.beginPath()
    c.moveTo(mid(points.length - 1)[0], mid(points.length - 1)[1])
    points.forEach((p, k) => c.quadraticCurveTo(p[0], p[1], mid(k)[0], mid(k)[1]))
    c.strokeStyle = MID
    c.lineWidth = 3
    c.stroke()

    c.beginPath()
    c.arc(cx, cy, disc * 1.09, 0, 2 * Math.PI)
    c.strokeStyle = HOT
    c.lineWidth = 1.5
    c.stroke()

    c.beginPath()
    c.arc(cx, cy, disc, 0, 2 * Math.PI)
    c.fillStyle = MID
    c.fill()

    c.beginPath()
    ;[
      [-0.62, 0.02],
      [-0.4, 0.02],
      [-0.3, 0.2],
      [-0.14, -0.42],
      [0.04, 0.36],
      [0.2, -0.2],
      [0.3, 0.02],
      [0.62, 0.02],
    ].forEach(([x, y]) => c.lineTo(cx + x * disc, cy + y * disc))
    c.strokeStyle = BACK
    c.lineWidth = disc * 0.07
    c.stroke()
    return
  }

  const plot = h - AXIS
  const step = w / n
  const gap = step > 4 ? 1 : 0
  c.fillStyle = c.strokeStyle = ramp(c.createLinearGradient(0, plot, 0, 0))
  if (model === 'mirror') {
    const both = c.createLinearGradient(0, 0, 0, plot)
    ;[HOT, MID, DEEP, MID, HOT].forEach((colour, i) => both.addColorStop(i / 4, colour))
    c.fillStyle = both
    bars.forEach((v, i) => {
      const height = Math.max(1, v * plot)
      c.fillRect(i * step + gap, (plot - height) / 2, step - 2 * gap, height)
    })
  } else if (model === 'led') {
    const rows = 20
    const row = plot / rows
    bars.forEach((v, i) => {
      for (let r = 0; r < Math.round(v * rows); r++) {
        c.fillStyle = r >= rows * 0.85 ? '#f87171' : r >= rows * 0.6 ? '#facc15' : '#4ade80'
        c.fillRect(i * step + gap, plot - (r + 1) * row + 1, step - 2 * gap, Math.max(1, row - 2))
      }
    })
  } else if (model === 'line') {
    c.beginPath()
    c.moveTo(0, plot)
    bars.forEach((v, i) => c.lineTo((i + 0.5) * step, plot - v * plot))
    c.lineTo(w, plot)
    c.globalAlpha = 0.3
    c.fill()
    c.globalAlpha = 1
    c.lineWidth = 2
    c.stroke()
  } else {
    bars.forEach((v, i) => c.fillRect(i * step + gap, plot - v * plot, step - 2 * gap, v * plot))
  }

  c.fillStyle = '#64748b'
  c.font = '10px ui-monospace, monospace'
  c.textBaseline = 'bottom'
  c.textAlign = 'left'
  for (let k = 0; k < 10; k++) {
    c.fillText(Math.round(20 * 1000 ** (k / 10)).toLocaleString('en-US'), (k / 10) * w + 2, h - 1)
  }
  c.textAlign = 'right'
  c.fillText('Hz', w - 2, h - 1)
}
