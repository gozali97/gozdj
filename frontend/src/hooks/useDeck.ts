import { useCallback, useEffect, useRef, useState } from 'react'
import type { BridgeCommand, BridgeEvent, DeckSlot } from '../lib/dj'

type DeckHandles = {
  frameRef: React.RefObject<HTMLIFrameElement>
  src: string
  ready: boolean
  playing: boolean
  time: number
  duration: number
  playbackRate: number
  error: string | null
  load: (videoId: string, startSeconds: number) => void
  play: () => void
  pause: () => void
  setVolume: (value: number) => void
  seekTo: (seconds: number) => void
  setPlaybackRate: (rate: number) => void
  poke: () => void
}

/**
 * Deck controller with VirtualDJ pitch/tempo control support.
 */
export function useDeck(slot: DeckSlot, src: string): DeckHandles {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRateState] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef<BridgeCommand[]>([])

  const send = useCallback((command: Omit<BridgeCommand, '__djxCmd'>) => {
    const payload: BridgeCommand = { __djxCmd: true, ...command }
    const frame = frameRef.current
    if (!frame || !frame.contentWindow) {
      pendingRef.current.push(payload)
      return
    }
    frame.contentWindow.postMessage(payload, src.startsWith('http') ? new URL(src).origin : '*')
  }, [src])

  useEffect(() => {
    const onMessage = (event: MessageEvent<BridgeEvent>) => {
      const data = event.data
      if (!data || data.__djx !== true || data.deck !== slot) return
      if (data.type === 'ready') {
        setReady(true)
        const queued = pendingRef.current
        pendingRef.current = []
        for (const command of queued) {
          const frame = frameRef.current
          frame?.contentWindow?.postMessage(command, event.origin || '*')
        }
        return
      }
      if (data.type === 'tick') {
        setTime(data.time || 0)
        setDuration(data.duration || 0)
        if (typeof data.rate === 'number' && data.rate > 0) {
          setPlaybackRateState(data.rate)
        }
        return
      }
      if (data.type === 'state') {
        setPlaying(data.playing)
        return
      }
      if (data.type === 'error') {
        setError(data.message)
        setPlaying(false)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [slot])

  useEffect(() => {
    if (!ready) return
    const id = window.setInterval(() => send({ cmd: 'query' }), 250)
    return () => window.clearInterval(id)
  }, [ready, send])

  const load = useCallback((videoId: string, startSeconds: number) => {
    setError(null)
    setTime(startSeconds)
    send({ cmd: 'load', videoId, start: startSeconds })
  }, [send])

  const play = useCallback(() => {
    setError(null)
    send({ cmd: 'play' })
  }, [send])

  const pause = useCallback(() => send({ cmd: 'pause' }), [send])
  const setVolume = useCallback((value: number) => send({ cmd: 'volume', value }), [send])
  const seekTo = useCallback((seconds: number) => send({ cmd: 'seek', seconds }), [send])
  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate)
    send({ cmd: 'rate', rate })
  }, [send])
  const poke = useCallback(() => send({ cmd: 'ping' }), [send])

  return {
    frameRef,
    src,
    ready,
    playing,
    time,
    duration,
    playbackRate,
    error,
    load,
    play,
    pause,
    setVolume,
    seekTo,
    setPlaybackRate,
    poke,
  }
}