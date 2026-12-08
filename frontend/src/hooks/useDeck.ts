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
  load: (videoId: string, startSeconds: number, autoplay?: boolean) => void
  play: () => void
  pause: () => void
  setVolume: (value: number) => void
  seekTo: (seconds: number) => void
  setPlaybackRate: (rate: number) => void
  poke: () => void
}

/**
 * Deck controller with VirtualDJ pitch/tempo control support.
 * Protected against spurious zero resets from YouTube player buffer cycles.
 */
export type DeckEvents = {
  /** The video played to its end. */
  onEnded?: () => void
  /** The player refused the video; code is the YouTube error code, 0 for bridge failures. */
  onError?: (code: number) => void
}

export function useDeck(slot: DeckSlot, src: string, events?: DeckEvents): DeckHandles {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRateState] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef<BridgeCommand[]>([])
  const readyRef = useRef(false)
  const eventsRef = useRef(events)
  eventsRef.current = events

  // Tracking refs to eliminate backward glitches
  const lastTimeRef = useRef(0)
  const userSeekingRef = useRef(false)
  const userSeekStampRef = useRef(0)

  const send = useCallback((command: Omit<BridgeCommand, '__djxCmd'>) => {
    const payload: BridgeCommand = { __djxCmd: true, ...command }
    const frame = frameRef.current
    // The bridge drops commands until its player exists, so hold them until it says ready.
    if (!readyRef.current || !frame || !frame.contentWindow) {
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
        readyRef.current = true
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
        const incomingTime = data.time || 0
        const incomingDuration = data.duration || 0

        if (incomingDuration > 0) {
          setDuration(incomingDuration)
        }

        // Ignore ticks if user just manually seeked within last 400ms to prevent rubber-banding
        if (Date.now() - userSeekStampRef.current < 400) {
          return
        }

        // CRITICAL FIX FOR FLICKER TO ZERO:
        // YouTube's getCurrentTime() intermittently drops to 0.00 during internal keyframe buffer cycles.
        // If the track is playing and was already at > 1.5s, drop any sudden jump back to 0.
        if (incomingTime === 0 && lastTimeRef.current > 1.5 && !userSeekingRef.current) {
          return
        }

        lastTimeRef.current = incomingTime
        setTime(incomingTime)

        if (typeof data.rate === 'number' && data.rate > 0) {
          setPlaybackRateState(data.rate)
        }
        return
      }
      if (data.type === 'state') {
        setPlaying(data.playing)
        if (data.ended) eventsRef.current?.onEnded?.()
        return
      }
      if (data.type === 'error') {
        setError(data.message)
        setPlaying(false)
        eventsRef.current?.onError?.(data.code)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [slot])

  const load = useCallback((videoId: string, startSeconds: number, autoplay = false) => {
    setError(null)
    lastTimeRef.current = startSeconds
    setTime(startSeconds)
    userSeekingRef.current = false
    send({ cmd: 'load', videoId, start: startSeconds, autoplay })
  }, [send])

  const play = useCallback(() => {
    setError(null)
    send({ cmd: 'play' })
  }, [send])

  const pause = useCallback(() => send({ cmd: 'pause' }), [send])
  const setVolume = useCallback((value: number) => send({ cmd: 'volume', value }), [send])

  const seekTo = useCallback((seconds: number) => {
    userSeekingRef.current = true
    userSeekStampRef.current = Date.now()
    lastTimeRef.current = seconds
    setTime(seconds)
    send({ cmd: 'seek', seconds })
    setTimeout(() => {
      userSeekingRef.current = false
    }, 500)
  }, [send])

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