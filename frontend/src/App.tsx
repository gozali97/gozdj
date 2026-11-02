import { useEffect, useMemo, useState } from 'react'
import { Mixer } from './components/Mixer'
import { loadDeckUrls } from './lib/soundboard'
import { api } from './wails'

type Tab = 'desk' | 'about'

export default function App() {
  const [deckUrls, setDeckUrls] = useState<Record<'A' | 'B', string> | null>(null)
  const [tab, setTab] = useState<Tab>('desk')
  const [queuePath, setQueuePath] = useState<string>('')

  useEffect(() => {
    let cancelled = false
    loadDeckUrls().then((urls) => {
      if (!cancelled) setDeckUrls(urls)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    api
      .queueFile()
      .then(setQueuePath)
      .catch(() => undefined)
  }, [])

  const bridgeReady = useMemo(() => Boolean(deckUrls?.A && deckUrls?.B), [deckUrls])

  if (!deckUrls) {
    return (
      <div className="flex h-full items-center justify-center bg-black text-[11px] uppercase tracking-[0.3em] text-zinc-600">
        starting deck bridge…
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-zinc-950 via-black to-zinc-950 text-zinc-100">
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-[10px] font-black tracking-tight text-zinc-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_4px_12px_rgba(139,92,246,0.45)] sm:h-8 sm:w-8 sm:text-xs">
            7X
          </span>
          <h1 className="flex items-baseline gap-2 text-sm font-bold tracking-[0.35em] text-zinc-100 sm:text-base">
            DJX
            <span className="hidden text-[9px] font-medium tracking-[0.25em] text-zinc-500 sm:inline">
              · Free YouTube DJ Mixer
            </span>
          </h1>
        </div>

        <div className="flex items-center gap-1.5">
          <nav className="flex items-center overflow-hidden rounded-full border border-zinc-700">
            <button
              type="button"
              onClick={() => setTab('desk')}
              className={`px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] transition sm:px-3 ${
                tab === 'desk' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Mixer
            </button>
            <button
              type="button"
              onClick={() => setTab('about')}
              className={`px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] transition sm:px-3 ${
                tab === 'about' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              About
            </button>
          </nav>
          <span
            className={`flex items-center gap-1 rounded-full border px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.18em] ${
              bridgeReady
                ? 'border-emerald-700/70 bg-emerald-950/50 text-emerald-300'
                : 'border-amber-700/70 bg-amber-950/50 text-amber-300'
            }`}
            title={deckUrls.A || 'bridge offline'}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${bridgeReady ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            bridge
          </span>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto scroll-thin px-3 pb-3 sm:px-4">
        {tab === 'desk' ? (
          <Mixer deckUrls={deckUrls} />
        ) : (
          <About queuePath={queuePath} deckUrls={deckUrls} />
        )}
      </main>
    </div>
  )
}

function About(props: { queuePath: string; deckUrls: Record<'A' | 'B', string> }) {
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-5 py-6 text-zinc-300">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-bold uppercase tracking-[0.4em] text-fuchsia-400">DJX</p>
        <h2 className="text-2xl font-black leading-tight tracking-tight text-white">
          A two deck YouTube mixer, running as a desktop app
        </h2>
        <p className="text-sm leading-relaxed text-zinc-400">
          Two YouTube players, one equal-power crossfader, an auto-mix that keeps a party rolling, and a
          soundboard that never leaves this machine.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card title="Two YouTube decks">
          Each deck is a real YouTube embed on its own loopback origin, so the player runs exactly like it
          does in a browser.
        </Card>
        <Card title="Equal-power crossfade">
          The fader follows a cos/sin curve, so perceived loudness stays steady through the middle instead of
          dipping.
        </Card>
        <Card title="Auto mix">
          The incoming deck starts on cue and the fader glides over 4, 8 or 16 seconds. Near the end of a
          track it fires by itself.
        </Card>
        <Card title="Queue on disk">
          The playlist is written to <code className="rounded bg-zinc-900 px-1 py-0.5 text-[11px] text-zinc-300">{props.queuePath || 'the app config dir'}</code>{' '}
          so a crash does not cost you the set.
        </Card>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5">
        <h3 className="mb-2 text-base font-bold text-white">Keyboard</h3>
        <ul className="grid gap-1 text-sm text-zinc-400 sm:grid-cols-2">
          <li>
            <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px]">1</kbd> …{' '}
            <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px]">9</kbd> — fire soundboard pads
          </li>
          <li>
            <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px]">Esc</kbd> — close the soundboard
          </li>
          <li>Drag a queue row onto a deck to load it</li>
          <li>Drag the platter in a circle to scrub</li>
        </ul>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5">
        <h3 className="mb-2 text-base font-bold text-white">Bridge</h3>
        <p className="text-sm leading-relaxed text-zinc-400">
          Deck A: <code className="text-[11px] text-zinc-300">{props.deckUrls.A}</code>
          <br />
          Deck B: <code className="text-[11px] text-zinc-300">{props.deckUrls.B}</code>
        </p>
        <p className="mt-2 text-xs text-zinc-500">
          Loopback only. Nothing is exposed beyond 127.0.0.1 and the listener dies with the window.
        </p>
      </div>

      <footer className="border-t border-zinc-900 pt-4 text-xs text-zinc-500">
        YouTube is a trademark of Google LLC. This app is not affiliated with YouTube.
      </footer>
    </section>
  )
}

function Card(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
      <h3 className="mb-1 text-sm font-bold text-white">{props.title}</h3>
      <p className="text-sm leading-relaxed text-zinc-400">{props.children}</p>
    </div>
  )
}