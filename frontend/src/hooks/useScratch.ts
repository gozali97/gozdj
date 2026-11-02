import { useCallback, useRef, useState } from 'react'

/** Circular drag on the platter, mapped to seconds of tape movement. */
const RADIANS_TO_SECONDS = 4 / (2 * Math.PI)

type ScrubState = {
  anchor: number
  accum: number
  wasPlaying: boolean
}

export type ScratchHooks = {
  active: boolean
  angle: number
  onStart: (pointer: { clientX: number; clientY: number }, el: HTMLElement) => void
  onMove: (pointer: { clientX: number; clientY: number }) => void
  onEnd: () => void
}

export function useScratch(options: {
  getTime: () => number
  getDuration: () => number
  isPlaying: () => boolean
  pause: () => void
  play: () => void
  seekTo: (seconds: number) => void
  scratchLoop: () => HTMLAudioElement | null
}): ScratchHooks {
  const stateRef = useRef<ScrubState>({ anchor: 0, accum: 0, wasPlaying: false })
  const lastAngleRef = useRef<number | null>(null)
  const [active, setActive] = useState(false)
  const [angle, setAngle] = useState(0)

  const onStart = useCallback(
    (pointer: { clientX: number; clientY: number }, el: HTMLElement) => {
      const rect = el.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      lastAngleRef.current = Math.atan2(pointer.clientY - cy, pointer.clientX - cx)
      stateRef.current = { anchor: options.getTime(), accum: 0, wasPlaying: options.isPlaying() }
      options.pause()
      const loop = options.scratchLoop()
      if (loop) {
        loop.volume = 0.32
        void loop.play().catch(() => undefined)
      }
      setActive(true)
      setAngle(0)
    },
    [options],
  )

  const onMove = useCallback(
    (pointer: { clientX: number; clientY: number }) => {
      const el = document.querySelector<HTMLElement>('[data-platter-active="true"]')
      if (!el || lastAngleRef.current === null) return
      const rect = el.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const current = Math.atan2(pointer.clientY - cy, pointer.clientX - cx)
      let delta = current - lastAngleRef.current
      if (delta > Math.PI) delta -= 2 * Math.PI
      if (delta < -Math.PI) delta += 2 * Math.PI
      lastAngleRef.current = current
      setAngle((prev) => prev - (180 * delta) / Math.PI)

      const seconds = -delta * RADIANS_TO_SECONDS
      if (seconds === 0) return
      stateRef.current.accum += seconds
      const total = options.getDuration()
      const target = Math.max(
        0,
        Math.min(Number.isFinite(total) && total > 0 ? total : Number.POSITIVE_INFINITY, stateRef.current.anchor + stateRef.current.accum),
      )
      options.seekTo(target)
    },
    [options],
  )

  const onEnd = useCallback(() => {
    const loop = options.scratchLoop()
    if (loop) {
      loop.pause()
      loop.currentTime = 0
    }
    if (stateRef.current.wasPlaying) options.play()
    lastAngleRef.current = null
    setActive(false)
  }, [options])

  return { active, angle, onStart, onMove, onEnd }
}