import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react'

const MIN = 0.22
const MAX = 0.78
const STEP = 0.02

function clamp(value: number): number {
  return Math.min(MAX, Math.max(MIN, value))
}

function readStored(key: string): number {
  try {
    const value = Number(localStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? clamp(value) : 0.5
  } catch {
    return 0.5
  }
}

/**
 * Two panes side by side with a draggable divider; stacked on narrow windows.
 * The left pane's share of the width is remembered under storageKey.
 */
export function SplitPanes(props: { storageKey: string; label: string; left: ReactNode; right: ReactNode }) {
  const [split, setSplit] = useState(() => readStored(props.storageKey))
  const [dragging, setDragging] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const commit = useCallback(
    (value: number) => {
      const next = clamp(value)
      setSplit(next)
      try {
        localStorage.setItem(props.storageKey, String(next))
      } catch {
        /* storage blocked */
      }
    },
    [props.storageKey],
  )

  const fromPointer = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (rect && rect.width > 0) commit((clientX - rect.left) / rect.width)
  }

  const style = { '--left': `${split}fr`, '--right': `${1 - split}fr` } as CSSProperties

  return (
    <div
      ref={containerRef}
      style={style}
      className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,var(--left))_0.75rem_minmax(0,var(--right))] lg:gap-0"
    >
      {props.left}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={props.label}
        aria-valuemin={Math.round(MIN * 100)}
        aria-valuemax={Math.round(MAX * 100)}
        aria-valuenow={Math.round(split * 100)}
        tabIndex={0}
        title="Drag to resize. Double-click to make both panels equal."
        onPointerDown={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDoubleClick={() => commit(0.5)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') commit(split - STEP)
          else if (event.key === 'ArrowRight') commit(split + STEP)
          else if (event.key === 'Home') commit(MIN)
          else if (event.key === 'End') commit(MAX)
          else return
          event.preventDefault()
        }}
        className="group hidden cursor-col-resize touch-none items-center justify-center focus:outline-none lg:flex"
      >
        <span
          className={`h-16 w-1 rounded-full transition ${
            dragging ? 'bg-cyan-300 shadow-[0_0_10px_#22d3ee]' : 'bg-cyan-900/80 group-hover:bg-cyan-400 group-focus-visible:bg-cyan-300'
          }`}
        />
      </div>
      {props.right}

      {dragging ? (
        // Covers the page while dragging so the video frame cannot swallow the pointer.
        <div
          className="fixed inset-0 z-50 cursor-col-resize"
          onPointerMove={(event) => fromPointer(event.clientX)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onPointerLeave={() => setDragging(false)}
        />
      ) : null}
    </div>
  )
}
