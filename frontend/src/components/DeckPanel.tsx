import { useCallback, useEffect, useRef, useState } from "react";
import type { DeckSlot } from "../lib/dj";
import {
  formatClock,
  isTikTokId,
  isTikTokLink,
  parseVideoId,
  sourceUrl,
} from "../lib/dj";
import type { DeckApi } from "./Mixer";
import type { ScratchHooks } from "../hooks/useScratch";
import { api } from "../wails";
import { EffectsRack } from "./EffectsRack";

type DeckPanelProps = {
  slot: DeckSlot;
  deck: DeckApi;
  label: string;
  videoId: string | null;
  startSeconds: number;
  thumbnailUrl: string | null;
  active: boolean;
  /** trackId is the playlist row the video came from, when it was dragged from the playlist. */
  onLoad: (
    videoId: string,
    startSeconds: number,
    thumbnailUrl?: string | null,
    trackId?: string | null,
  ) => void;
  scratch: ScratchHooks;
};

type Meta = {
  title: string;
  authorName: string;
  thumbnailUrl: string;
};

const LOOP_SIZES = [1, 2, 4, 8, 16];

type DeckView = "video" | "vinyl";
const VIEW_KEY = "gozStudio.deck.view";

function storedView(): DeckView {
  try {
    return localStorage.getItem(VIEW_KEY) === "vinyl" ? "vinyl" : "video";
  } catch {
    return "video";
  }
}

const TRANSPORT =
  "flex h-9 items-center justify-center gap-1 rounded-md border text-[10px] font-bold uppercase tracking-wider transition disabled:pointer-events-none disabled:opacity-40";
const TRANSPORT_IDLE =
  "border-slate-700 bg-slate-800 text-slate-300 hover:border-cyan-600 hover:text-cyan-200 active:bg-cyan-500 active:text-slate-950";

export function DeckPanel(props: DeckPanelProps) {
  const { slot, deck } = props;
  const [input, setInput] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(props.deck.error);
  const [dragOver, setDragOver] = useState(false);
  const [view, setView] = useState<DeckView>(storedView);

  const chooseView = (next: DeckView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* storage blocked */
    }
  };

  // Alternate upload suggestion
  const [alternates, setAlternates] = useState<
    Array<{ videoId: string; title: string; authorName: string }>
  >([]);
  const [searchingAlt, setSearchingAlt] = useState(false);

  // VirtualDJ Features
  const [pitch, setPitch] = useState(0);
  const [bpm] = useState(128.0);
  const [activeLoop, setActiveLoop] = useState<number | null>(null);
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [hotCues, setHotCues] = useState<(number | null)[]>([
    null,
    null,
    null,
    null,
  ]);

  // Pitch bend nudge offset
  const [bend, setBend] = useState<number | null>(null);

  // Scrubber drag state
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekTime, setSeekTime] = useState(0);

  const accentRing =
    slot === "A"
      ? "border-sky-400 shadow-[0_0_28px_rgba(56,189,248,0.4)] ring-1 ring-sky-400/40"
      : "border-teal-400 shadow-[0_0_28px_rgba(45,212,191,0.4)] ring-1 ring-teal-400/40";

  useEffect(() => {
    setError(deck.error);
    if (deck.error && meta?.title) {
      // Find alternate upload automatically
      setSearchingAlt(true);
      api
        .playlistItems(
          `https://www.youtube.com/results?search_query=${encodeURIComponent(meta.title)}`,
        )
        .then((res) => {
          if (res && res.items) {
            const alts = res.items
              .filter((it) => it.videoId !== props.videoId)
              .slice(0, 3);
            setAlternates(alts);
          }
        })
        .catch(() => undefined)
        .finally(() => setSearchingAlt(false));
    }
  }, [deck.error, meta?.title, props.videoId]);

  useEffect(() => {
    setHotCues([null, null, null, null]);
    setActiveLoop(null);
    setLoopStart(null);
    setPitch(0);
    setAlternates([]);
  }, [props.videoId]);

  useEffect(() => {
    if (!props.videoId) {
      setMeta(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    // TikTok details come from the backend's cache, filled when the link was resolved.
    (isTikTokId(props.videoId)
      ? api.tiktokMeta(props.videoId)
      : api.videoMeta(`https://www.youtube.com/watch?v=${props.videoId}`)
    )
      .then((result) => {
        if (cancelled) return;
        setMeta({
          title: result.title || "",
          authorName: result.authorName || "",
          thumbnailUrl: result.thumbnailUrl || "",
        });
      })
      .catch(() => {
        if (!cancelled) setMeta(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.videoId]);

  // Depends on the stable setter, not on `deck`: that object is new on every player tick.
  const setPlaybackRate = deck.setPlaybackRate;
  useEffect(() => {
    const baseRate = 1 + pitch / 100;
    const finalRate = bend !== null ? baseRate + bend : baseRate;
    setPlaybackRate(finalRate);
  }, [pitch, bend, setPlaybackRate]);

  useEffect(() => {
    if (!deck.playing || activeLoop === null || loopStart === null) return;
    const beatSec = 60 / bpm;
    const loopDuration = activeLoop * beatSec;
    if (deck.time >= loopStart + loopDuration) {
      deck.seekTo(loopStart);
    }
  }, [deck.time, deck.playing, activeLoop, loopStart, bpm, deck]);

  const commit = useCallback(
    (raw: string) => {
      // A TikTok link pasted on the deck plays straight away, once the backend has resolved it.
      if (isTikTokLink(raw)) {
        setError(null);
        setAlternates([]);
        setLoading(true);
        api
          .tiktokMeta(raw.trim())
          .then((meta) => {
            setInput(sourceUrl(meta.videoId));
            props.onLoad(meta.videoId, 0, meta.thumbnailUrl || null);
            deck.load(meta.videoId, 0, true);
          })
          .catch((err) => setError(String(err)))
          .finally(() => setLoading(false));
        return;
      }
      const videoId = parseVideoId(raw);
      if (!videoId) {
        setError("Could not read a YouTube or TikTok video from that URL.");
        return;
      }
      setError(null);
      setAlternates([]);
      setInput(`https://www.youtube.com/watch?v=${videoId}`);
      props.onLoad(videoId, 0, null);
      deck.load(videoId, 0);
    },
    [deck, props],
  );

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const payload = event.dataTransfer.getData("application/x-djx-track");
    if (payload) {
      try {
        const parsed = JSON.parse(payload) as {
          id?: string;
          videoId?: string;
          startSeconds?: number;
          thumbnailUrl?: string;
        };
        if (parsed.videoId) {
          props.onLoad(
            parsed.videoId,
            parsed.startSeconds ?? 0,
            parsed.thumbnailUrl ?? null,
            parsed.id ?? null,
          );
          deck.load(parsed.videoId, parsed.startSeconds ?? 0);
          return;
        }
      } catch {
        /* fall through */
      }
    }
    const raw =
      event.dataTransfer.getData("text/uri-list") ||
      event.dataTransfer.getData("text/plain");
    if (raw) commit(raw);
  };

  const triggerHotCue = (index: number) => {
    const cue = hotCues[index];
    if (cue !== null) {
      deck.seekTo(cue);
      if (!deck.playing) deck.play();
    } else {
      const next = [...hotCues];
      next[index] = deck.time;
      setHotCues(next);
    }
  };

  const clearHotCue = (e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    const next = [...hotCues];
    next[index] = null;
    setHotCues(next);
  };

  const toggleLoop = (beats: number) => {
    if (activeLoop === beats) {
      setActiveLoop(null);
      setLoopStart(null);
    } else {
      setActiveLoop(beats);
      setLoopStart(deck.time);
    }
  };

  const triggerBrake = () => {
    if (!deck.playing) return;
    let curRate = 1 + pitch / 100;
    const step = curRate / 15;
    const interval = setInterval(() => {
      curRate -= step;
      if (curRate <= 0.25) {
        clearInterval(interval);
        deck.pause();
        deck.setPlaybackRate(1 + pitch / 100);
      } else {
        deck.setPlaybackRate(curRate);
      }
    }, 80);
  };

  const frameSrc = deck.src
    ? `${deck.src}${deck.src.includes("?") ? "&" : "?"}v=1`
    : "";
  const currentBpm = Number((bpm * (1 + pitch / 100)).toFixed(1));
  const displayTime = isSeeking ? seekTime : deck.time;
  const totalDuration = Math.max(1, deck.duration || 1);
  const progressPercent = Math.min(
    100,
    Math.max(0, (displayTime / totalDuration) * 100),
  );
  const title = !props.videoId
    ? props.label
    : loading
      ? "Loading…"
      : meta?.title || props.videoId;
  const subtitle = !props.videoId
    ? "Drop a track here or paste a URL"
    : loading
      ? ""
      : meta?.authorName || "";

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      className={`flex flex-col gap-2 rounded-xl border bg-slate-900/60 p-2.5 transition-all ${
        props.active ? accentRing : "border-slate-800"
      } ${dragOver ? "ring-2 ring-cyan-400/80 ring-offset-2 ring-offset-slate-950" : ""}`}
    >
      {/* Title bar: deck badge, track, tempo, clock; the scrubber sits right under it */}
      <div className="flex flex-col gap-1.5 rounded-lg border border-cyan-950 bg-slate-950/80 p-1.5">
        <div className="flex items-stretch gap-2">
          <span
            aria-hidden
            className={`flex w-8 shrink-0 items-center justify-center rounded-md text-sm font-black transition-colors ${
              deck.playing
                ? "bg-sky-500 text-slate-950 shadow-[0_0_12px_rgba(56,189,248,0.7)]"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            {slot}
          </span>
          <span className="sr-only">
            {deck.playing ? "playing" : "stopped"}
          </span>
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <h2 className="truncate text-xs font-semibold leading-tight text-slate-100">
              {title}
            </h2>
            <p className="truncate text-[10px] leading-tight text-cyan-400/80">
              {subtitle || "\u00a0"}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end justify-center border-l border-slate-800 pl-2 font-mono tabular-nums">
            <span className="text-[8px] font-bold tracking-widest text-slate-500">
              BPM
            </span>
            <span className="text-xs font-bold text-cyan-300">
              {currentBpm.toFixed(1)}
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end justify-center border-l border-slate-800 pl-2 font-mono tabular-nums">
            <span className="text-xs font-bold text-cyan-300" title="Elapsed">
              {formatClock(displayTime)}
            </span>
            <span className="text-[10px] text-slate-400" title="Remaining">
              -{formatClock(Math.max(0, deck.duration - displayTime))}
            </span>
          </div>
        </div>

        <div className="relative flex items-center h-4 w-full">
          <div className="absolute inset-y-1.5 inset-x-0 rounded-full bg-slate-950 border border-slate-800 overflow-hidden pointer-events-none">
            <div
              className={`h-full ${
                slot === "A"
                  ? "bg-gradient-to-r from-sky-600 via-sky-400 to-cyan-300 shadow-[0_0_10px_rgba(56,189,248,0.7)]"
                  : "bg-gradient-to-r from-teal-600 via-teal-400 to-cyan-300 shadow-[0_0_10px_rgba(45,212,191,0.7)]"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <input
            type="range"
            min={0}
            max={totalDuration}
            step={0.1}
            value={displayTime}
            onPointerDown={() => {
              setIsSeeking(true);
              setSeekTime(deck.time);
            }}
            onChange={(event) => {
              const next = Number(event.target.value);
              setSeekTime(next);
            }}
            onPointerUp={(event) => {
              const next = Number((event.target as HTMLInputElement).value);
              setIsSeeking(false);
              deck.seekTo(next);
            }}
            aria-label={`deck ${slot} position`}
            disabled={!props.videoId}
            className="relative z-10 w-full h-4 opacity-0 cursor-pointer disabled:cursor-not-allowed"
          />

          <div
            className="absolute top-1/2 -translate-y-1/2 pointer-events-none h-4 w-4 rounded-full bg-white border-2 border-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.9)] -ml-2"
            style={{ left: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* URL input */}
      <div className="flex shrink-0 gap-1.5">
        <input
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onPaste={(event) => {
            const raw = event.clipboardData.getData("text/plain").trim();
            if (isTikTokLink(raw) || parseVideoId(raw)) {
              event.preventDefault();
              commit(raw);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit(input);
          }}
          placeholder="Paste YouTube or TikTok URL"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
        />
        <button
          type="button"
          onClick={() => commit(input)}
          className="shrink-0 rounded-lg bg-gradient-to-r from-sky-500 to-cyan-500 px-3 py-1 text-[11px] font-bold text-slate-950 shadow-md hover:from-sky-400 hover:to-cyan-400 transition"
        >
          Load
        </button>
        <div
          role="group"
          aria-label="Deck view"
          className="flex shrink-0 overflow-hidden rounded-lg border border-slate-700"
        >
          {(["video", "vinyl"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              onClick={() => chooseView(option)}
              className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                view === option
                  ? "bg-cyan-500 text-slate-950"
                  : "bg-slate-950 text-slate-400 hover:text-cyan-200"
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {/* Error banner + Alternate upload suggestions */}
      {error ? (
        <div className="rounded-lg border border-rose-900/80 bg-rose-950/60 p-2 text-[10px] text-rose-300 flex flex-col gap-1.5">
          <div className="flex items-start gap-1.5">
            <span className="text-rose-400 font-bold">⚠️</span>
            <div className="flex-1">
              <p className="font-semibold">{error}</p>
              <p className="text-[9px] text-rose-400/80 mt-0.5">
                Kreator memblokir embed untuk video ini. Klik upload alternatif
                di bawah untuk memutar versi lain dari lagu ini:
              </p>
            </div>
          </div>

          {searchingAlt ? (
            <p className="text-[9px] text-slate-400 italic">
              Mencari upload alternatif…
            </p>
          ) : alternates.length > 0 ? (
            <div className="flex flex-col gap-1 mt-0.5 border-t border-rose-900/50 pt-1.5">
              <span className="text-[9px] font-bold text-cyan-300 uppercase">
                Pilih Versi Lain (Playable):
              </span>
              {alternates.map((alt) => (
                <button
                  key={alt.videoId}
                  type="button"
                  onClick={() =>
                    commit(`https://www.youtube.com/watch?v=${alt.videoId}`)
                  }
                  className="flex items-center justify-between rounded bg-slate-900/90 border border-slate-700 px-2 py-1 text-left text-slate-200 hover:border-cyan-400 hover:text-cyan-200 transition"
                >
                  <span className="line-clamp-1 flex-1 text-[10px] font-medium">
                    {alt.title}
                  </span>
                  <span className="shrink-0 rounded bg-cyan-950 px-1.5 py-0.5 text-[8px] font-bold text-cyan-300 ml-2">
                    PLAY
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Stage (video or turntable) + Pitch Fader */}
      <div className="flex min-h-0 items-stretch gap-2">
        {/* The stage keeps 16:9 at any deck width; the block wrapper lets aspect-ratio set the height. */}
        <div className="min-w-0 flex-1">
          <div className="relative aspect-video max-h-[60vh] min-h-[7.5rem] w-full overflow-hidden rounded-lg bg-black ring-1 ring-cyan-900/40">
            {frameSrc ? (
              <iframe
                ref={deck.frameRef}
                src={frameSrc}
                title={`deck-${slot}`}
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
                tabIndex={view === "vinyl" ? -1 : undefined}
                className="h-full w-full"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center px-2 text-center text-[9px] uppercase tracking-widest text-slate-600">
                drop or paste URL
              </div>
            )}
            {/* Laid over the player, not swapped for it: the iframe must stay mounted to keep playing. */}
            {view === "vinyl" ? (
              <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-slate-900 to-slate-950 p-2">
                <Turntable
                  thumbnailUrl={
                    props.thumbnailUrl ?? (meta?.thumbnailUrl || null)
                  }
                  playing={deck.playing}
                  interactive={Boolean(props.videoId)}
                  scratch={props.scratch}
                />
              </div>
            ) : null}
          </div>
        </div>

        {/* Pitch Slider */}
        <div className="flex flex-col items-center justify-between rounded-lg border border-cyan-950/60 bg-slate-950/80 px-1 py-1 text-[9px]">
          <span className="font-mono text-[8px] text-slate-400">PITCH</span>
          <span className="font-mono text-[9px] font-bold text-cyan-300">
            {pitch > 0 ? `+${pitch.toFixed(1)}` : `${pitch.toFixed(1)}`}%
          </span>
          <div className="relative h-24 w-6 flex items-center justify-center">
            <input
              type="range"
              min={-16}
              max={16}
              step={0.1}
              value={pitch}
              onChange={(e) => setPitch(Number(e.target.value))}
              className="absolute h-6 w-20 -rotate-90 accent-cyan-400 cursor-pointer"
              title="VirtualDJ Tempo Pitch Slider (-16% / +16%)"
            />
          </div>
          <button
            type="button"
            onClick={() => setPitch(0)}
            className="rounded border border-slate-700 bg-slate-900 px-1 text-[8px] text-slate-300 hover:text-white"
          >
            RESET
          </button>
        </div>
      </div>

      {/* Transport */}
      <div className="grid grid-cols-[1fr_1fr_1fr_1.5fr_1.5fr] gap-1.5">
        <button
          type="button"
          onPointerDown={() => setBend(-0.06)}
          onPointerUp={() => setBend(null)}
          onPointerCancel={() => setBend(null)}
          title="Pitch Bend -"
          className={`${TRANSPORT} ${TRANSPORT_IDLE}`}
        >
          NUDGE –
        </button>
        <button
          type="button"
          onPointerDown={() => setBend(0.06)}
          onPointerUp={() => setBend(null)}
          onPointerCancel={() => setBend(null)}
          title="Pitch Bend +"
          className={`${TRANSPORT} ${TRANSPORT_IDLE}`}
        >
          NUDGE +
        </button>
        <button
          type="button"
          onClick={triggerBrake}
          disabled={!props.videoId || !deck.playing}
          title="VirtualDJ Turntable Brake Stop"
          className={`${TRANSPORT} border-rose-900/60 bg-rose-950/40 text-rose-300 hover:bg-rose-900 hover:text-white`}
        >
          BRAKE
        </button>
        <button
          type="button"
          onClick={() => deck.pause()}
          disabled={!props.videoId}
          title="Pause"
          aria-label="Pause"
          className={`${TRANSPORT} ${TRANSPORT_IDLE}`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden
          >
            <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
          </svg>
          <span>Pause</span>
        </button>
        <button
          type="button"
          onClick={() => deck.play()}
          disabled={!props.videoId}
          title="Play"
          aria-label="Play"
          className={`${TRANSPORT} ${
            deck.playing
              ? "border-cyan-300 bg-cyan-500 text-slate-950 shadow-[0_0_14px_rgba(6,182,212,0.7)]"
              : TRANSPORT_IDLE
          }`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden
          >
            <path d="M8 5v14l11-7z" />
          </svg>
          <span>Play</span>
        </button>
      </div>

      {/* Hot Cues & Beat Loops */}
      <div className="grid grid-cols-2 gap-2 border-t border-slate-800/80 pt-2">
        <div className="flex flex-col gap-1">
          <div className="flex justify-between items-center text-[9px] font-bold text-slate-400">
            <span>HOT CUES</span>
            <span className="text-[8px] text-slate-500">Tap to set / jump</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {hotCues.map((cue, idx) => {
              const active = cue !== null;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => triggerHotCue(idx)}
                  className={`group relative flex flex-col items-center justify-center rounded py-1 border transition ${
                    active
                      ? "border-sky-400 bg-sky-950 text-sky-200 font-bold shadow-[0_0_8px_rgba(56,189,248,0.4)]"
                      : "border-slate-800 bg-slate-900/80 text-slate-500 hover:border-slate-700"
                  }`}
                >
                  <span className="text-[9px]">CUE {idx + 1}</span>
                  <span className="text-[7px] font-mono">
                    {active ? formatClock(cue) : "--:--"}
                  </span>
                  {active && (
                    <span
                      onClick={(e) => clearHotCue(e, idx)}
                      className="absolute -top-1 -right-1 hidden group-hover:block bg-rose-600 text-white rounded-full w-3.5 h-3.5 text-[8px] leading-tight"
                      title="Clear cue"
                    >
                      ×
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex justify-between items-center text-[9px] font-bold text-slate-400">
            <span>BEAT LOOPS</span>
            <span className="text-[8px] text-slate-500">Quantized roll</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {LOOP_SIZES.map((beats) => {
              const active = activeLoop === beats;
              return (
                <button
                  key={beats}
                  type="button"
                  onClick={() => toggleLoop(beats)}
                  className={`rounded py-1 text-center font-bold text-[9px] border transition ${
                    active
                      ? "border-cyan-400 bg-cyan-950 text-cyan-200 shadow-[0_0_8px_rgba(34,211,238,0.5)] animate-pulse"
                      : "border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  {beats}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Effects Rack */}
      <EffectsRack />
    </div>
  );
}

/** Half of 33⅓ rpm (one turn every 3.6 s): real speed looked too fast on screen. */
const SPIN_DEG_PER_MS = 0.1;
/** How fast the platter reaches full speed or stops, like a direct-drive motor. */
const SPIN_EASE_MS = 220;

/** Record and tonearm shown in place of the video; dragging the record in a circle scratches. */
function Turntable(props: {
  thumbnailUrl: string | null;
  playing: boolean;
  interactive: boolean;
  scratch: ScratchHooks;
}) {
  const platterRef = useRef<HTMLDivElement | null>(null);
  const discRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  // Rotation is kept across play, pause and scratch so the record never jumps back to 0°.
  const baseAngleRef = useRef(0);
  const scratchAngleRef = useRef(0);
  const speedRef = useRef(0);
  const { scratch, interactive } = props;

  const paint = useCallback(() => {
    const angle = baseAngleRef.current + scratchAngleRef.current;
    if (discRef.current) discRef.current.style.transform = `rotate(${angle}deg)`;
  }, []);

  // The hand moves the record while scratching; release keeps the position it was left at.
  useEffect(() => {
    if (scratch.active) {
      scratchAngleRef.current = scratch.angle;
      speedRef.current = 0;
    } else if (scratchAngleRef.current !== 0) {
      baseAngleRef.current += scratchAngleRef.current;
      scratchAngleRef.current = 0;
    }
    paint();
  }, [scratch.active, scratch.angle, paint]);

  // Motor: spins up on play, coasts down on pause.
  // It ignores prefers-reduced-motion on purpose: WebKitGTK reports it whenever GTK animations are off
  // (Cinnamon's default), and a still record would hide whether the deck is playing.
  useEffect(() => {
    if (scratch.active) return;
    const target = props.playing ? SPIN_DEG_PER_MS : 0;
    if (target === 0 && speedRef.current === 0) return;
    let last = performance.now();
    let handle = requestAnimationFrame(function step(now) {
      const dt = Math.min(now - last, 100);
      last = now;
      speedRef.current += (target - speedRef.current) * Math.min(1, dt / SPIN_EASE_MS);
      if (target === 0 && speedRef.current < 0.002) speedRef.current = 0;
      baseAngleRef.current = (baseAngleRef.current + speedRef.current * dt) % 360;
      paint();
      if (target !== 0 || speedRef.current !== 0) handle = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(handle);
  }, [props.playing, scratch.active, paint]);

  return (
    <div className="relative aspect-[5/4] h-full shrink-0">
      <div
        ref={platterRef}
        data-platter-active={scratch.active ? "true" : "false"}
        tabIndex={interactive ? 0 : undefined}
        role={interactive ? "slider" : undefined}
        aria-label={
          interactive
            ? "Vinyl platter: drag in a circle to scrub audio"
            : undefined
        }
        onPointerDown={(event) => {
          if (!interactive) return;
          event.preventDefault();
          platterRef.current?.setPointerCapture(event.pointerId);
          draggingRef.current = true;
          scratch.onStart(
            { clientX: event.clientX, clientY: event.clientY },
            event.currentTarget,
          );
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current) return;
          scratch.onMove({ clientX: event.clientX, clientY: event.clientY });
        }}
        onPointerUp={(event) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          try {
            platterRef.current?.releasePointerCapture(event.pointerId);
          } catch {
            /* capture already gone */
          }
          scratch.onEnd();
        }}
        onPointerCancel={() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          scratch.onEnd();
        }}
        className={`relative aspect-square h-full touch-none select-none rounded-full bg-gradient-to-br from-slate-600 via-slate-800 to-slate-950 p-[3.5%] transition-shadow duration-500 ${
          props.playing ? "ring-2 ring-cyan-400/70 shadow-[0_0_26px_rgba(34,211,238,0.35)]" : "ring-1 ring-slate-600/60 shadow-[0_10px_28px_rgba(0,0,0,0.7)]"
        } ${
          interactive
            ? "cursor-grab active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
            : ""
        }`}
      >
        {/* Everything inside the disc turns with the record. */}
        <div ref={discRef} className="relative h-full w-full rounded-full will-change-transform">
          {/* Strobe dots on the platter edge: the clearest sign of speed. */}
          <div
            className="absolute -inset-[3.2%] rounded-full"
            style={{
              background:
                "repeating-conic-gradient(rgba(203,213,225,0.55) 0deg 2.2deg, transparent 2.2deg 7.5deg)",
              WebkitMask: "radial-gradient(circle, transparent 66%, #000 67.5%, #000 70%, transparent 71%)",
              mask: "radial-gradient(circle, transparent 66%, #000 67.5%, #000 70%, transparent 71%)",
            }}
          />
          {/* Vinyl with grooves */}
          <div
            className="absolute inset-0 rounded-full bg-black shadow-[inset_0_0_18px_rgba(0,0,0,0.95)]"
            style={{
              background:
                "repeating-radial-gradient(circle at 50% 50%, #050608 0px, #050608 1.5px, #15181d 2px, #050608 2.6px)",
            }}
          />
          {/* Artwork label, large like a picture disc */}
          <div className="absolute inset-[13%] overflow-hidden rounded-full ring-2 ring-black/80 shadow-[0_0_0_3px_rgba(15,23,42,0.9),inset_0_0_14px_rgba(0,0,0,0.6)]">
            {props.thumbnailUrl ? (
              <img
                src={props.thumbnailUrl}
                alt=""
                draggable={false}
                className="h-full w-full scale-[1.35] object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-cyan-700 via-sky-900 to-slate-950 text-[10px] font-black uppercase tracking-[0.3em] text-cyan-100/80">
                gozStudio
              </div>
            )}
          </div>
          {/* Position marker, like the stripe on a control vinyl */}
          <div className="absolute left-1/2 top-[1%] h-[13%] w-[2.2%] -translate-x-1/2 rounded-full bg-cyan-300 shadow-[0_0_10px_rgba(103,232,249,0.95)]" />
        </div>
        {/* Light reflection stays still while the record turns. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-[3.5%] rounded-full"
          style={{
            background:
              "conic-gradient(from 20deg, transparent 0deg, rgba(255,255,255,0.10) 25deg, transparent 60deg, transparent 180deg, rgba(255,255,255,0.07) 205deg, transparent 240deg)",
          }}
        />
        <div className="absolute left-1/2 top-1/2 z-10 h-[5%] w-[5%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-slate-200 to-slate-600 shadow-md ring-1 ring-black/60" />
      </div>

      {/* Tonearm: on the record while playing, parked beside it otherwise. */}
      <svg
        viewBox="0 0 125 100"
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <g
          style={{
            transformOrigin: "108px 16px",
            transform: `rotate(${props.playing ? 0 : -25}deg)`,
            transition: "transform 0.6s ease",
          }}
        >
          <line
            x1="108"
            y1="16"
            x2="114"
            y2="6.6"
            stroke="#475569"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <line
            x1="108"
            y1="16"
            x2="78"
            y2="62.9"
            stroke="#cbd5e1"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <line
            x1="78.6"
            y1="62"
            x2="75.4"
            y2="67"
            stroke="#334155"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </g>
        <circle cx="108" cy="16" r="7" fill="#1e293b" stroke="#64748b" />
        <circle cx="108" cy="16" r="2.5" fill="#94a3b8" />
      </svg>
    </div>
  );
}
