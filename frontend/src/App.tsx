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
      <div className="flex h-full items-center justify-center bg-slate-950 text-[11px] uppercase tracking-[0.3em] text-cyan-500/70">
        starting ocean deck bridge…
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-[#071326] via-[#050c18] to-[#030712] text-slate-100">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-cyan-950/60 bg-slate-950/60 px-3 py-2 backdrop-blur sm:px-4">
        <div className="flex items-center gap-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-sky-400 via-cyan-500 to-teal-400 text-[10px] font-black tracking-tight text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_14px_rgba(14,165,233,0.55)] sm:h-8 sm:w-8 sm:text-xs">
            GS
          </span>
          <h1 className="flex items-baseline gap-2 text-sm font-bold tracking-[0.35em] text-sky-100 sm:text-base">
            gozStudio
            <span className="hidden text-[9px] font-medium tracking-[0.25em] text-cyan-400/70 sm:inline">
              · Ocean YouTube DJ Mixer
            </span>
          </h1>
        </div>

        <div className="flex items-center gap-1.5">
          <nav className="flex items-center overflow-hidden rounded-full border border-cyan-900/60 bg-slate-900/80 p-0.5">
            <button
              type="button"
              onClick={() => setTab('desk')}
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] transition sm:px-3 ${
                tab === 'desk'
                  ? 'bg-gradient-to-r from-sky-600 to-cyan-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-cyan-200'
              }`}
            >
              Mixer
            </button>
            <button
              type="button"
              onClick={() => setTab('about')}
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] transition sm:px-3 ${
                tab === 'about'
                  ? 'bg-gradient-to-r from-sky-600 to-cyan-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-cyan-200'
              }`}
            >
              About
            </button>
          </nav>
          <span
            className={`flex items-center gap-1 rounded-full border px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.18em] ${
              bridgeReady
                ? 'border-teal-500/50 bg-teal-950/60 text-teal-300 shadow-[0_0_10px_rgba(20,184,166,0.25)]'
                : 'border-amber-500/50 bg-amber-950/60 text-amber-300'
            }`}
            title={deckUrls.A || 'bridge offline'}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${bridgeReady ? 'bg-teal-400 animate-pulse' : 'bg-amber-400'}`} />
            bridge
          </span>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto scroll-thin px-3 pb-3 pt-2 sm:px-4">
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
    <section className="mx-auto flex max-w-3xl flex-col gap-5 py-6 text-slate-300">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-bold uppercase tracking-[0.4em] text-cyan-400">gozStudio</p>
        <h2 className="text-2xl font-black leading-tight tracking-tight text-white">
          A two deck YouTube mixer in Ocean Blue theme, running as a desktop app
        </h2>
        <p className="text-sm leading-relaxed text-slate-400">
          Two YouTube players, one equal-power crossfader, an auto-mix that keeps a party rolling, and a
          soundboard that never leaves this machine.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card title="Two YouTube decks">
          Each deck is a real YouTube embed on its own loopback origin, so the player runs exactly like it
          does in a browser with full sound fidelity.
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
          The playlist is written to <code className="rounded bg-slate-900 border border-slate-800 px-1 py-0.5 text-[11px] text-cyan-300">{props.queuePath || 'the app config dir'}</code>{' '}
          so a crash does not cost you the set.
        </Card>
      </div>

      <div className="rounded-2xl border border-cyan-950/80 bg-slate-950/80 p-5 shadow-lg">
        <h3 className="mb-2 text-base font-bold text-white">Keyboard Controls</h3>
        <ul className="grid gap-1 text-sm text-slate-400 sm:grid-cols-2">
          <li>
            <kbd className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">1</kbd> …{' '}
            <kbd className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">9</kbd> — fire soundboard pads
          </li>
          <li>
            <kbd className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">Esc</kbd> — close the soundboard
          </li>
          <li>Drag a queue row onto a deck to load it</li>
          <li>Drag the platter in a circle to scrub audio</li>
        </ul>
      </div>

      <div className="rounded-2xl border border-cyan-950/80 bg-slate-950/80 p-5 shadow-lg">
        <h3 className="mb-2 text-base font-bold text-white">Bridge Info</h3>
        <p className="text-sm leading-relaxed text-slate-400">
          Deck A: <code className="text-[11px] text-sky-300">{props.deckUrls.A}</code>
          <br />
          Deck B: <code className="text-[11px] text-teal-300">{props.deckUrls.B}</code>
        </p>
        <p className="mt-2 text-xs text-slate-500">
          Loopback only. Nothing is exposed beyond 127.0.0.1 and the listener dies with the window.
        </p>
      </div>

      <footer className="border-t border-slate-900 pt-4 text-xs text-slate-500">
        gozStudio · YouTube is a trademark of Google LLC. This app is not affiliated with YouTube.
      </footer>
    </section>
  )
}

function Card(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-cyan-950/80 bg-slate-950/80 p-4 shadow-md">
      <h3 className="mb-1 text-sm font-bold text-sky-200">{props.title}</h3>
      <p className="text-sm leading-relaxed text-slate-400">{props.children}</p>
    </div>
  )
}