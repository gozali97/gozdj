// Thin wrapper over the generated Wails bindings.
// In `wails dev` the generated files exist; in a plain `vite` run they do not.
// Both shapes are handled so the UI never dies on import.

type Track = {
  id: string;
  videoId: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  startSeconds: number;
  folder: string;
};

type Meta = {
  videoId: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
};

type PlaylistResult = {
  playlistId: string;
  playlistTitle: string;
  items: Array<{
    videoId: string;
    title: string;
    authorName: string;
    thumbnailUrl: string;
  }>;
  truncated: boolean;
};

export type EQState = {
  error: string;
  enabled: boolean;
  preset: string;
  preamp: number;
  gains: number[];
  freqs: number[];
  builtin: string[];
  user: string[];
  model: string;
  models: string[];
};

export type FXDef = {
  id: string;
  name: string;
  description: string;
  params: Array<{
    name: string;
    label: string;
    min: number;
    max: number;
    step: number;
    default: number;
  }>;
};

export type FXView = {
  error: string;
  defs: FXDef[];
  units: Record<string, { on: boolean; params: Record<string, number> }>;
};

const hasBridge = (): boolean =>
  typeof window !== "undefined" &&
  typeof (window as unknown as { go?: unknown }).go !== "undefined";

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  if (!hasBridge()) throw new Error("desktop bridge unavailable");
  const mod = await import("../wailsjs/go/main/App");
  const fn = (
    mod as unknown as Record<string, (...a: unknown[]) => Promise<T>>
  )[method];
  if (typeof fn !== "function") throw new Error(`binding ${method} missing`);
  return fn(...args);
}

export const api = {
  available: hasBridge,

  videoMeta: (url: string) => call<Meta>("VideoMeta", url),

  playlistItems: (url: string) => call<PlaylistResult>("PlaylistItems", url),

  /** Resolves a TikTok link or embed code; videoId comes back as "tiktok:<id>". */
  tiktokMeta: (raw: string) =>
    call<Meta & { duration: number }>("TikTokMeta", raw),

  deckUrls: () => call<Record<string, string>>("DeckURLs"),

  loadQueue: () => call<Track[]>("LoadQueue"),

  saveQueue: (items: Track[]) => call<string>("SaveQueue", items),

  queueFile: () => call<string>("QueueFile"),

  eqState: () => call<EQState>("GetEQState"),
  setBandGain: (band: number, db: number) =>
    call<void>("SetBandGain", band, db),
  setPreamp: (db: number) => call<void>("SetPreamp", db),
  setEqEnabled: (on: boolean) => call<EQState>("SetEQEnabled", on),
  setVisualizerModel: (model: string) =>
    call<EQState>("SetVisualizerModel", model),
  applyPreset: (name: string) => call<EQState>("ApplyPreset", name),
  savePreset: (name: string) => call<EQState>("SavePreset", name),
  renamePreset: (oldName: string, newName: string) =>
    call<EQState>("RenamePreset", oldName, newName),
  deletePreset: (name: string) => call<EQState>("DeletePreset", name),

  fxState: () => call<FXView>("GetFXState"),
  setFx: (id: string, on: boolean, params: Record<string, number>) =>
    call<FXView>("SetFX", id, on, params),
};

/** Subscribes to a backend event; returns the unsubscribe function. */
export function onEvent<T>(
  name: string,
  handler: (payload: T) => void,
): () => void {
  if (!hasBridge()) return () => undefined;
  let off: (() => void) | null = null;
  let cancelled = false;
  void import("../wailsjs/runtime/runtime").then((runtime) => {
    if (!cancelled) off = runtime.EventsOn(name, handler);
  });
  // On Windows the spectrum is measured inside the webview and arrives as a DOM event.
  const local = (event: Event) => handler((event as CustomEvent<T>).detail);
  const localName = name === "spectrum" ? "gozdsp:spectrum" : "";
  if (localName) window.addEventListener(localName, local);
  return () => {
    cancelled = true;
    off?.();
    if (localName) window.removeEventListener(localName, local);
  };
}
