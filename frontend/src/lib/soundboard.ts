import airhornSound from '../assets/sounds/freesound_community-dj-airhorn-sound-39405.mp3'
import scratchSound from '../assets/sounds/naymyokyaw-dj-scratch-pattern-4-452583.mp3'
import ohYeahSound from '../assets/sounds/saboteurcomics-oh-yeah-407752.mp3'
import reverseFxSound from '../assets/sounds/soundreality-re-verse-dj-fx-344132.mp3'
import streetClapSound from '../assets/sounds/spinopel-clapping-from-a-street-concert-336402.mp3'

export type SoundPad = {
  key: string
  kind: 'builtin' | 'custom'
  index: number
  sound?: CustomSound
}

export type CustomSound = {
  id: string
  name: string
  emoji: string
  mime: string
  blob: Blob
  createdAt: number
}

export const BUILTIN_PADS = [
  { id: 'airhorn', src: airhornSound, emoji: '📯', label: 'Airhorn' },
  { id: 'scratch', src: scratchSound, emoji: '💿', label: 'Scratch' },
  { id: 'ohYeah', src: ohYeahSound, emoji: '😎', label: 'Oh yeah' },
  { id: 'reverseFx', src: reverseFxSound, emoji: '⏪', label: 'Reverse FX' },
  { id: 'streetClap', src: streetClapSound, emoji: '👏', label: 'Street clap' },
] as const

export const PAD_EMOJIS = [
  '🔥', '💥', '✨', '🎉', '🎵', '🎶', '🔊', '📢', '🥁', '🎸', '🎹', '🎤',
  '👏', '🙌', '😎', '🤩', '😂', '🥳', '⚡', '💫', '🌟', '❤️', '💜', '💙',
  '💚', '💛', '🧡', '🤍', '🖤', '💯', '✅', '❌', '⚠️', '🛑', '🚀', '🎯',
  '🏆', '💎', '🌈', '🌙', '☀️', '🌊', '🍀', '🌸', '🍕', '🍻', '🎮', '🎲',
]

export const MAX_PADS = 24
export const MAX_PAD_BYTES = 5 * 1024 * 1024
export const ORDER_KEY = 'gozStudio.soundboard.order'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gozStudio-custom-sounds', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('sounds')) {
        db.createObjectStore('sounds', { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export async function listCustomSounds(): Promise<CustomSound[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('sounds', 'readonly').objectStore('sounds').getAll()
    request.onsuccess = () => {
      const rows = (request.result ?? []) as CustomSound[]
      rows.sort((a, b) => a.createdAt - b.createdAt)
      resolve(rows)
    }
    request.onerror = () => reject(request.error)
  })
}

export async function addCustomSound(input: { name: string; emoji: string; file: File }): Promise<CustomSound | { error: 'bad_type' | 'too_large' | 'too_many' }> {
  if (!input.file.type.startsWith('audio/')) return { error: 'bad_type' }
  if (input.file.size > MAX_PAD_BYTES) return { error: 'too_large' }
  const existing = await listCustomSounds()
  if (existing.length >= MAX_PADS) return { error: 'too_many' }

  const sound: CustomSound = {
    id: crypto.randomUUID(),
    name: input.name.trim() || input.file.name.replace(/\.[^.]+$/, ''),
    emoji: input.emoji || '🎵',
    mime: input.file.type,
    blob: input.file,
    createdAt: Date.now(),
  }
  const db = await openDb()
  const tx = db.transaction('sounds', 'readwrite')
  tx.objectStore('sounds').put(sound)
  await done(tx)
  return sound
}

export async function updateCustomSound(id: string, patch: Partial<Pick<CustomSound, 'name' | 'emoji'>>): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('sounds', 'readwrite')
  const store = tx.objectStore('sounds')
  const row = await new Promise<CustomSound | undefined>((resolve, reject) => {
    const request = store.get(id)
    request.onsuccess = () => resolve(request.result as CustomSound | undefined)
    request.onerror = () => reject(request.error)
  })
  if (row) store.put({ ...row, ...patch })
  await done(tx)
}

export async function deleteCustomSound(id: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('sounds', 'readwrite')
  tx.objectStore('sounds').delete(id)
  await done(tx)
}

export function readOrder(): string[] {
  try {
    const raw = localStorage.getItem(ORDER_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

export function writeOrder(order: string[]): void {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order))
  } catch {
    /* storage full or blocked */
  }
}

export function layoutPads(customs: CustomSound[], order: string[]): SoundPad[] {
  const map = new Map<string, SoundPad>()
  BUILTIN_PADS.forEach((pad, index) => {
    const key = `builtin:${pad.id}`
    map.set(key, { key, kind: 'builtin', index })
  })
  for (const sound of customs) {
    const key = `custom:${sound.id}`
    map.set(key, { key, kind: 'custom', index: -1, sound })
  }
  const known = new Set(order)
  const ordered = order.filter((key) => map.has(key))
  for (const key of map.keys()) {
    if (!known.has(key)) ordered.push(key)
  }
  return ordered.map((key) => map.get(key)!).filter(Boolean)
}

export function moveKey(order: string[], from: string, to: string): string[] {
  const fromIndex = order.indexOf(from)
  const toIndex = order.indexOf(to)
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return order
  const next = order.slice()
  next.splice(fromIndex, 1)
  next.splice(toIndex, 0, from)
  return next
}

export async function loadDeckUrls(): Promise<Record<'A' | 'B', string>> {
  try {
    const urls = await import('../wails').then((m) => m.api.deckUrls())
    if (urls && urls.A && urls.B) return { A: urls.A, B: urls.B }
  } catch {
    /* dev server fallback */
  }
  return { A: '', B: '' }
}