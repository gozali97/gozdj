import { useEffect, useRef } from "react";
import { onEvent } from "../wails";

/** Pixels the strip moves for each spectrum frame. */
const STEP = 2;
/** Bass, mids, highs: drawn back to front, so the bass forms the outline. */
const COLOURS = ["#0369a1", "#0ea5e9", "#a5f3fc"];

/**
 * Scrolling waveform above the deck. A YouTube stream cannot be read ahead,
 * so the strip shows the audio that just played: the newest slice is at the right edge.
 */
export function Waveform() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let columns: number[][] = [];
    let handle = 0;

    const draw = () => {
      handle = 0;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (
        canvas.width !== Math.round(w * dpr) ||
        canvas.height !== Math.round(h * dpr)
      ) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#020617";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#164e63";
      ctx.fillRect(0, h / 2, w, 1);

      columns = columns.slice(-Math.ceil(w / STEP));
      const start = w - columns.length * STEP;
      COLOURS.forEach((colour, band) => {
        ctx.fillStyle = colour;
        columns.forEach((column, i) => {
          const half = column[band] * (h / 2 - 2);
          if (half >= 0.5)
            ctx.fillRect(start + i * STEP, h / 2 - half, STEP, half * 2);
        });
      });
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(w - 1, 0, 1, h);
    };
    const schedule = () => {
      if (!handle) handle = requestAnimationFrame(draw);
    };

    const off = onEvent<number[]>("spectrum", (bars) => {
      const third = Math.floor(bars.length / 3);
      if (third === 0) return;
      columns.push(
        [0, 1, 2].map((band) => {
          const slice = bars.slice(band * third, (band + 1) * third);
          // Squared so quiet passages stay thin and the beats stand out.
          return (slice.reduce((sum, v) => sum + v, 0) / third) ** 2;
        }),
      );
      schedule();
    });
    const observer = new ResizeObserver(schedule);
    observer.observe(canvas);
    schedule();
    return () => {
      off();
      observer.disconnect();
      if (handle) cancelAnimationFrame(handle);
    };
  }, []);

  return (
    <div className="relative h-16 shrink-0 overflow-hidden rounded-xl border border-cyan-950/70 bg-slate-950">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Scrolling waveform of the audio that just played"
        className="absolute inset-0 h-full w-full"
      />
    </div>
  );
}
