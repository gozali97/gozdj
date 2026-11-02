// Thin wrapper over the generated Wails bindings.
// In `wails dev` the generated files exist; in a plain `vite` run they do not.
// Both shapes are handled so the UI never dies on import.

type Track = {
  id: string
  videoId: string
  title: string
  authorName: string
  thumbnailUrl: string
  startSeconds: number
}

type Meta = {
  videoId: string
  title: string
  authorName: string
  thumbnailUrl: string
}

type PlaylistResult = {
  playlistId: string
  playlistTitle: string
  items: Array<{
    videoId: string
    title: string
    authorName: string
    thumbnailUrl: string
  }>
  truncated: boolean
}

const hasBridge = (): boolean =>
  typeof window !== 'undefined' &&
  typeof (window as unknown as { go?: unknown }).go !== 'undefined'

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  if (!hasBridge()) throw new Error('desktop bridge unavailable')
  const mod = await import('../wailsjs/go/main/App')
  const fn = (mod as unknown as Record<string, (...a: unknown[]) => Promise<T>>)[method]
  if (typeof fn !== 'function') throw new Error(`binding ${method} missing`)
  return fn(...args)
}

export const api = {
  available: hasBridge,

  videoMeta: (url: string) => call<Meta>('VideoMeta', url),

  playlistItems: (url: string) => call<PlaylistResult>('PlaylistItems', url),

  deckUrls: () => call<Record<string, string>>('DeckURLs'),

  loadQueue: () => call<Track[]>('LoadQueue'),

  saveQueue: (items: Track[]) => call<string>('SaveQueue', items),

  queueFile: () => call<string>('QueueFile'),
}