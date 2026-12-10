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
          <div className="relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border border-cyan-400/40 bg-slate-900 shadow-[0_0_12px_rgba(56,189,248,0.4)]">
            <img
              src="/images/Blue Eagle GozStudio Logo.png"
              alt="gozStudio Logo"
              className="h-full w-full object-contain p-0.5"
            />
          </div>
          <h1 className="flex items-baseline gap-2 text-sm font-bold tracking-[0.35em] text-sky-100 sm:text-base">
            gozStudio
            <span className="hidden text-[9px] font-medium tracking-[0.25em] text-cyan-400/70 sm:inline">
              · VirtualDJ YouTube Pro Deck Mixer
            </span>
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {/* Quick VirtualDJ Mode Badges */}
          <div className="hidden md:flex items-center gap-1.5 text-[9px] font-mono text-cyan-300/80">
            <span className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-800/40">10-BAND EQ</span>
            <span className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-800/40">HOT CUES</span>
            <span className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-800/40">BEAT LOOPS</span>
            <span className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-800/40">VISUALIZER</span>
          </div>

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
              Features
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
          <Mixer deckUrl={deckUrls.A} />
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
        <div className="flex items-center gap-3">
          <img
            src="/images/Blue Eagle GozStudio Logo.png"
            alt="gozStudio Eagle"
            className="h-10 w-10 object-contain rounded-lg border border-cyan-400/40 p-0.5 bg-slate-900 shadow-[0_0_12px_rgba(56,189,248,0.3)]"
          />
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.4em] text-cyan-400">gozStudio Pro</p>
            <h2 className="text-2xl font-black leading-tight tracking-tight text-white">
              VirtualDJ Pro features engineered for desktop YouTube mixing
            </h2>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-slate-400">
          One YouTube deck with a real 10-band equalizer, a live spectrum visualizer, a playlist that keeps playing, 4 Hot Cue memory slots, Beat Loops (1, 2, 4, 8, 16 beats), Turntable Brake stop and a soundboard.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card title="10-Band Equalizer & Preamp">
          Real equalizer from 31 Hz to 16 kHz, ±12 dB per band, with a preamp, bypass switch, eight built-in presets and your own saved presets. Runs on the deck audio itself (PipeWire on Linux, Web Audio inside the player on Windows), so it shapes the YouTube sound directly.
        </Card>
        <Card title="Spectrum Visualizer">
          Live spectrum of what you hear, after the equalizer, in six models: Bars, Mirror, LED, Line, Circular and Pulse.
        </Card>
        <Card title="Continuous Playlist">
          <b>Play all</b> runs the whole playlist: when a track ends the next one starts, and videos that cannot be embedded are skipped. Turn <b>Repeat</b> on to loop the list.
        </Card>
        <Card title="4 Hot Cues">
          Jump instantly to song drops, chorus, or intro cue points. Hover over an assigned cue to clear it anytime.
        </Card>
        <Card title="Auto Beat Loops & Slicer">
          Quantized seamless looping for 1, 2, 4, 8, or 16 beats. Reseeks automatically to create buildups and live remixes.
        </Card>
        <Card title="Effects Unit">
          Five effects that act on the music itself and can be combined: <b>Filter</b> (LPF/HPF sweep), <b>Echo</b>, <b>Reverb</b>, <b>Flanger</b> and <b>Trans</b> gate. <b>Kill FX</b> switches them all off at once.
        </Card>
        <Card title="Turntable Motor Brake">
          Simulates turning off the vinyl motor with an authentic pitch spin-down deceleration.
        </Card>
      </div>

      <div className="rounded-2xl border border-cyan-950/80 bg-slate-950/80 p-5 shadow-lg">
        <h3 className="mb-2 text-base font-bold text-white">Keyboard Shortcuts</h3>
        <ul className="grid gap-1 text-sm text-slate-400 sm:grid-cols-2">
          <li>
            <kbd className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">1</kbd> …{' '}
            <kbd className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">9</kbd> — fire soundboard pads
          </li>
          <li>
            <kbd className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">Esc</kbd> — close soundboard modal
          </li>
          <li>Drag a playlist track onto the deck to load it</li>
          <li>Rotate vinyl platter with mouse pointer to scratch</li>
        </ul>
      </div>

      <footer className="border-t border-slate-900 pt-4 text-xs text-slate-500">
        gozStudio · YouTube is a trademark of Google LLC. VirtualDJ is a trademark of Atomix Productions.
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