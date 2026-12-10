// Small shared helpers: YouTube id parsing, time formatting, equal-power curve.

export type DeckSlot = "A" | "B";

export type Track = {
  id: string;
  videoId: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  startSeconds: number;
  /** Playlist folder name; empty for a track that is not filed anywhere. */
  folder: string;
};

export type Meta = {
  videoId: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
};

export const DECK_TAG = "application/x-djx-track";
export const URL_TAG = "text/uri-list";

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VIDEO_IN_TEXT_RE =
  /(?:v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/|\/v\/)([A-Za-z0-9_-]{11})/;
const LIST_IN_TEXT_RE = /[?&]list=([A-Za-z0-9_-]+)/;

/** A TikTok post is stored in Track.videoId as this prefix plus its numeric id. */
export const TIKTOK_PREFIX = "tiktok:";
// Full links, embed codes (<iframe src=".../player/v1/ID">) and short links.
const TIKTOK_ID_IN_TEXT_RE =
  /tiktok\.com\/(?:@[\w.-]*\/video\/|v\/|embed\/(?:v2\/)?|player\/v1\/)(\d{15,22})/;
const TIKTOK_SHORT_RE = /(?:vm|vt)\.tiktok\.com\/[\w-]+|tiktok\.com\/t\/[\w-]+/;

/** True for any TikTok video link the backend can resolve, short links and embed codes included. */
export function isTikTokLink(input: string | null | undefined): boolean {
  if (!input) return false;
  return TIKTOK_ID_IN_TEXT_RE.test(input) || TIKTOK_SHORT_RE.test(input);
}

export function isTikTokId(videoId: string | null | undefined): boolean {
  return Boolean(videoId?.startsWith(TIKTOK_PREFIX));
}

/** Link to a track's source page: YouTube watch page or TikTok post. */
export function sourceUrl(videoId: string): string {
  return isTikTokId(videoId)
    ? `https://www.tiktok.com/embed/v2/${videoId.slice(TIKTOK_PREFIX.length)}`
    : watchUrl(videoId);
}

export function parseVideoId(input: string | null | undefined): string | null {
  if (!input) return null;
  const text = input.trim();
  if (!text) return null;
  // m.tiktok.com/v/<digits> would otherwise pass for a YouTube /v/ link.
  if (isTikTokLink(text)) return null;
  if (VIDEO_ID_RE.test(text)) return text;
  const match = text.match(VIDEO_IN_TEXT_RE);
  if (match) return match[1];
  if (text.includes("youtu")) {
    try {
      const parsed = new URL(
        text.startsWith("http") ? text : `https://${text}`,
      );
      const fromQuery = parsed.searchParams.get("v");
      if (fromQuery && VIDEO_ID_RE.test(fromQuery)) return fromQuery;
      for (const part of parsed.pathname.split("/").filter(Boolean)) {
        if (VIDEO_ID_RE.test(part)) return part;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function parsePlaylistId(
  input: string | null | undefined,
): string | null {
  if (!input) return null;
  const text = input.trim();
  if (!text) return null;
  const direct = text.match(LIST_IN_TEXT_RE);
  if (direct) return direct[1];
  if (/^[A-Za-z]{2}[A-Za-z0-9_-]{14,}$/.test(text)) return text;
  try {
    const parsed = new URL(text.startsWith("http") ? text : `https://${text}`);
    const list = parsed.searchParams.get("list");
    if (list && /^[A-Za-z0-9_-]+$/.test(list)) return list;
  } catch {
    return null;
  }
  return null;
}

export function isPlaylistUrl(input: string | null | undefined): boolean {
  return parsePlaylistId(input) !== null;
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function thumbUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

/** Equal-power pan: keeps perceived loudness steady across the fader. */
export function equalPower(position: number): { left: number; right: number } {
  const clamped = Math.min(1, Math.max(0, position));
  const angle = (Math.PI / 2) * clamped;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

export function formatLongClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const s = total % 60;
  const m = Math.floor((total / 60) % 60);
  const h = Math.floor(total / 3600);
  return h > 0
    ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
    : `${m}:${s.toString().padStart(2, "0")}`;
}

export function parseClock(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  if (/^\d+$/.test(trimmed)) return Math.max(0, parseInt(trimmed, 10));
  const parts = trimmed.split(":").map((p) => p.trim());
  if (parts.some((p) => p === "" || !/^\d+$/.test(p))) return null;
  const nums = parts.map((p) => parseInt(p, 10));
  if (nums.some((n) => Number.isNaN(n))) return null;
  if (nums.length === 2) return nums[0] * 60 + nums[1];
  if (nums.length === 3) return nums[0] * 3600 + nums[1] * 60 + nums[2];
  return null;
}

export function makeTrack(
  videoId: string,
  meta?: Partial<Meta> & { startSeconds?: number },
): Track {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${videoId}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id,
    videoId,
    title:
      meta?.title?.trim() ||
      (isTikTokId(videoId) ? "TikTok video" : "YouTube video"),
    authorName: meta?.authorName?.trim() || "",
    thumbnailUrl:
      meta?.thumbnailUrl?.trim() ||
      (isTikTokId(videoId) ? "" : thumbUrl(videoId)),
    startSeconds: meta?.startSeconds ?? 0,
    folder: "",
  };
}

export function deckLabel(slot: DeckSlot): string {
  return slot === "A" ? "A" : "B";
}

// The bridge speaks over postMessage; keep one typed envelope.
export type BridgeEvent =
  | { __djx: true; deck: DeckSlot; type: "ready" }
  | {
      __djx: true;
      deck: DeckSlot;
      type: "tick";
      time: number;
      duration: number;
      rate?: number;
    }
  | {
      __djx: true;
      deck: DeckSlot;
      type: "state";
      playing: boolean;
      ended: boolean;
    }
  | {
      __djx: true;
      deck: DeckSlot;
      type: "error";
      code: number;
      message: string;
    };

export type BridgeCommand = {
  __djxCmd: true;
  cmd:
    | "load"
    | "play"
    | "pause"
    | "volume"
    | "seek"
    | "query"
    | "ping"
    | "rate";
  videoId?: string;
  start?: number;
  autoplay?: boolean;
  value?: number;
  seconds?: number;
  rate?: number;
};
