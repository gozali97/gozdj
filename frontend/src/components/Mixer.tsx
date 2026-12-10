import { useCallback, useEffect, useRef, useState } from "react";
import type { Track } from "../lib/dj";
import { useDeck } from "../hooks/useDeck";
import { DeckPanel } from "./DeckPanel";
import { Playlist, type PlaylistHandle } from "./Playlist";
import { SoundPanel } from "./SoundPanel";
import { SplitPanes } from "./SplitPanes";
import { Soundboard } from "./Soundboard";
import { Waveform } from "./Waveform";
import { useScratch } from "../hooks/useScratch";

type MixerProps = {
  deckUrl: string;
};

type DeckApi = ReturnType<typeof useDeck>;

type Loaded = {
  videoId: string;
  startSeconds: number;
  thumbnailUrl: string | null;
  /** Playlist row the video came from; null for a URL pasted straight onto the deck. */
  trackId: string | null;
};

const VOLUME_KEY = "gozStudio.volume";
const REPEAT_KEY = "gozStudio.playlist.repeat";

// Error codes that mean "this video will never play here". YouTube: bad id, removed, embedding blocked.
// 1001/1002 come from the bridge: TikTok download failed / downloaded file would not decode.
const UNPLAYABLE = new Set([2, 5, 100, 101, 150, 152, 153, 1001, 1002]);
const MAX_SKIPS = 5;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}

export function Mixer({ deckUrl }: MixerProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [volume, setVolume] = useState(() => {
    const value = Number(stored(VOLUME_KEY) ?? "0.9");
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.9;
  });
  const [repeat, setRepeat] = useState(() => stored(REPEAT_KEY) === "1");

  const playlistRef = useRef<PlaylistHandle | null>(null);
  const scratchLoopRef = useRef<HTMLAudioElement | null>(null);
  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  // True while the playlist is driving the deck: only then are unplayable videos skipped.
  const continuousRef = useRef(false);
  const skipsRef = useRef(0);
  const skipTimerRef = useRef<number | null>(null);
  const lastAdvanceRef = useRef(0);
  const advanceRef = useRef<() => void>(() => undefined);

  const deck = useDeck("A", deckUrl, {
    onEnded: () => advanceRef.current(),
    onError: (code) => {
      if (
        !continuousRef.current ||
        !UNPLAYABLE.has(code) ||
        skipsRef.current >= MAX_SKIPS
      )
        return;
      skipsRef.current += 1;
      if (skipTimerRef.current !== null)
        window.clearTimeout(skipTimerRef.current);
      // Long enough to read why the track is being skipped.
      skipTimerRef.current = window.setTimeout(() => {
        skipTimerRef.current = null;
        advanceRef.current();
      }, 2500);
    },
  });
  const deckRef = useRef<DeckApi>(deck);
  deckRef.current = deck;

  const cancelSkip = useCallback(() => {
    if (skipTimerRef.current !== null)
      window.clearTimeout(skipTimerRef.current);
    skipTimerRef.current = null;
  }, []);

  useEffect(() => cancelSkip, [cancelSkip]);

  /** Loads a playlist track and starts it; from here the playlist continues on its own. */
  const playTrack = useCallback(
    (track: Track) => {
      cancelSkip();
      continuousRef.current = true;
      lastAdvanceRef.current = Date.now();
      setLoaded({
        videoId: track.videoId,
        startSeconds: track.startSeconds,
        thumbnailUrl: track.thumbnailUrl,
        trackId: track.id,
      });
      deckRef.current.load(track.videoId, track.startSeconds, true);
    },
    [cancelSkip],
  );

  advanceRef.current = () => {
    // A load makes the player report the old video's end once more; that must not skip a track.
    if (Date.now() - lastAdvanceRef.current < 800) return;
    const next = playlistRef.current?.neighbor(1, repeatRef.current) ?? null;
    if (next) playTrack(next);
    else continuousRef.current = false;
  };

  /** A video put on the deck by hand (pasted URL or dragged row): cued, the user presses play. */
  const loadManual = useCallback(
    (
      videoId: string,
      startSeconds: number,
      thumbnailUrl?: string | null,
      trackId?: string | null,
    ) => {
      cancelSkip();
      continuousRef.current = false;
      setLoaded({
        videoId,
        startSeconds,
        thumbnailUrl: thumbnailUrl ?? null,
        trackId: trackId ?? null,
      });
    },
    [cancelSkip],
  );

  useEffect(() => {
    if (deck.playing) skipsRef.current = 0;
  }, [deck.playing]);

  // The setter is stable; `deck` itself is a new object on every player tick.
  const setDeckVolume = deck.setVolume;
  useEffect(() => {
    setDeckVolume(volume);
    store(VOLUME_KEY, String(volume));
  }, [volume, setDeckVolume]);

  useEffect(() => {
    store(REPEAT_KEY, repeat ? "1" : "0");
  }, [repeat]);

  useEffect(() => {
    const audio = new Audio("/naymyokyaw-dj-scratch-pattern-4-452583.mp3");
    audio.loop = true;
    audio.preload = "auto";
    scratchLoopRef.current = audio;
    return () => {
      audio.pause();
      scratchLoopRef.current = null;
    };
  }, []);

  const scratch = useScratch({
    getTime: () => deckRef.current.time,
    getDuration: () => deckRef.current.duration,
    isPlaying: () => deckRef.current.playing,
    pause: () => deckRef.current.pause(),
    play: () => deckRef.current.play(),
    seekTo: (seconds) => deckRef.current.seekTo(seconds),
    scratchLoop: () => scratchLoopRef.current,
  });

  const videoId = loaded?.videoId ?? null;

  return (
    <div className="flex flex-col gap-2">
      <Waveform />
      <SplitPanes
        storageKey="gozStudio.split"
        label="Resize the visualizer and the video deck"
        left={<SoundPanel />}
        right={
          <DeckPanel
            slot="A"
            deck={deck}
            label="DECK"
            videoId={videoId}
            startSeconds={loaded?.startSeconds ?? 0}
            thumbnailUrl={loaded?.thumbnailUrl ?? null}
            active
            onLoad={loadManual}
            scratch={scratch}
          />
        }
      />

      <div className="grid grid-cols-1 gap-2 md:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex items-center gap-3 rounded-xl border border-cyan-950/60 bg-gradient-to-b from-slate-950 via-[#071326] to-slate-950 p-2.5 shadow-lg ring-1 ring-cyan-500/10">
          <div className="flex min-w-[13rem] flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-[0.3em] text-cyan-400">
                Volume
              </span>
              <span className="flex items-center gap-1 text-slate-400">
                <VolumeGlyph />
                <span className="font-mono text-[10px] tabular-nums text-cyan-300">
                  {Math.round(volume * 100)}
                </span>
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(event) => setVolume(Number(event.target.value))}
              aria-label="Deck volume"
              className="channel-vol-horizontal h-6 w-full"
            />
            <span className="text-[9px] leading-tight text-slate-500">
              Vinyl view: drag the record in a circle to scratch
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-cyan-900/40 bg-gradient-to-b from-slate-900/90 to-slate-950/95 p-2.5">
          <Soundboard />
        </div>
      </div>

      <Playlist
        ref={playlistRef}
        currentId={loaded?.trackId ?? null}
        playing={deck.playing}
        repeat={repeat}
        onRepeatChange={setRepeat}
        onPlay={playTrack}
      />
    </div>
  );
}

function VolumeGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className="text-sky-400/90"
    >
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M15.54 8.46a5 5 0 010 7.07" />
      <path d="M17.66 6.34a8 8 0 010 11.32" />
    </svg>
  );
}

export type { DeckApi };
