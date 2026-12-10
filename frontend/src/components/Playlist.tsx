import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { api } from "../wails";
import type { Track } from "../lib/dj";
import {
  makeTrack,
  parsePlaylistId,
  parseVideoId,
  parseClock,
  formatLongClock,
  isTikTokLink,
  sourceUrl,
  watchUrl,
} from "../lib/dj";

export type PlaylistHandle = {
  /** The track delta rows away from the one playing, or null at the end of the list. */
  neighbor: (delta: 1 | -1, wrap: boolean) => Track | null;
  items: () => Track[];
};

type PlaylistProps = {
  /** Row id of the track on the deck, or null when the deck plays something outside the list. */
  currentId: string | null;
  playing: boolean;
  repeat: boolean;
  onRepeatChange: (repeat: boolean) => void;
  /** Load the track and start it. */
  onPlay: (track: Track) => void;
};

const MIN_HEIGHT = 220;
const MAX_HEIGHT = 2000;
const HEIGHT_KEY = "gozStudio.playlist.height";

function clampHeight(value: number): number {
  return Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)));
}

function storedHeight(): number | null {
  try {
    const raw = localStorage.getItem(HEIGHT_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? clampHeight(value) : null;
  } catch {
    return null;
  }
}

const FOLDERS_KEY = "gozStudio.playlist.folders";

function storedFolders(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(FOLDERS_KEY) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter(
          (name): name is string =>
            typeof name === "string" && name.trim() !== "",
        )
      : [];
  } catch {
    return [];
  }
}

/** The tracks of one folder; null means every track. */
function inFolder(list: Track[], folder: string | null): Track[] {
  return folder === null ? list : list.filter((item) => item.folder === folder);
}

// One column template for the header and every row, so the columns line up.
const ROW_GRID =
  "grid items-center gap-2 px-2 grid-cols-[1.75rem_3rem_minmax(0,1fr)_4.5rem_6.75rem] md:grid-cols-[1.75rem_3rem_minmax(0,2fr)_minmax(0,1fr)_4.5rem_7rem_6.75rem]";
const FOLDER_BUTTON =
  "rounded border py-1 text-[10px] font-bold transition disabled:pointer-events-none disabled:opacity-40";
const FOLDER_BUTTON_IDLE =
  "border-slate-700 bg-slate-900 text-slate-300 hover:border-cyan-500 hover:text-cyan-200";
const ROW_BUTTON =
  "h-6 w-6 rounded border text-[10px] transition disabled:opacity-30";
const ROW_BUTTON_IDLE =
  "border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800";

export const Playlist = forwardRef<PlaylistHandle, PlaylistProps>(
  function Playlist(props, ref) {
    const [items, setItems] = useState<Track[]>([]);
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [height, setHeight] = useState<number | null>(storedHeight);
    // shortcut: the folder list lives in localStorage (tracks carry their own folder in SQLite), move it to a SQLite table if empty folders must survive a profile reset.
    const [folders, setFolders] = useState<string[]>(storedFolders);
    /** Folder on screen; null shows every track. */
    const [activeFolder, setActiveFolder] = useState<string | null>(null);
    const [folderName, setFolderName] = useState("");
    const [confirmDelete, setConfirmDelete] = useState(false);
    /** Folder the running playlist stays inside; null plays through every track. */
    const scopeRef = useRef<string | null>(null);
    /** Row being dragged, so a folder knows what was dropped on it without parsing the deck's drag payload. */
    const draggedRef = useRef<string | null>(null);
    const itemsRef = useRef<Track[]>([]);
    const listRef = useRef<HTMLDivElement | null>(null);
    const dragRef = useRef<{ startY: number; startHeight: number } | null>(
      null,
    );
    const hydrated = useRef(false);
    const [loaded, setLoaded] = useState(false);
    const currentIdRef = useRef(props.currentId);
    const lastIndexRef = useRef(0);

    itemsRef.current = items;
    currentIdRef.current = props.currentId;
    const visible = inFolder(items, activeFolder);
    const visibleIndex = visible.findIndex(
      (item) => item.id === props.currentId,
    );
    const scopedIndex = inFolder(items, scopeRef.current).findIndex(
      (item) => item.id === props.currentId,
    );
    // Remembered so that removing the playing row still continues with the row that took its place.
    if (scopedIndex >= 0) lastIndexRef.current = scopedIndex;

    // Load playlist from SQLite on startup
    useEffect(() => {
      if (hydrated.current) return;
      hydrated.current = true;
      api
        .loadQueue()
        .then((saved) => {
          if (!Array.isArray(saved) || saved.length === 0) return;
          setItems(saved);
          // A folder only the saved tracks know about (cleared storage) is listed again.
          setFolders((prev) =>
            Array.from(
              new Set([
                ...prev,
                ...saved.map((item) => item.folder).filter(Boolean),
              ]),
            ),
          );
        })
        .catch(() => undefined)
        .finally(() => setLoaded(true));
    }, []);

    // Auto-sync entire playlist to SQLite whenever items change.
    // Never before the stored list has arrived: saving the empty start state would wipe it.
    useEffect(() => {
      if (!loaded) return;
      const timer = window.setTimeout(() => {
        void api.saveQueue(items).catch(() => undefined);
      }, 300);
      return () => window.clearTimeout(timer);
    }, [items, loaded]);

    useEffect(() => {
      try {
        localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders));
      } catch {
        /* storage blocked */
      }
    }, [folders]);

    // The delete confirmation lapses on its own, so a stray second click much later deletes nothing.
    useEffect(() => {
      if (!confirmDelete) return;
      const timer = window.setTimeout(() => setConfirmDelete(false), 3000);
      return () => window.clearTimeout(timer);
    }, [confirmDelete]);

    const neighbor = useCallback(
      (delta: 1 | -1, wrap: boolean): Track | null => {
        const list = inFolder(itemsRef.current, scopeRef.current);
        if (list.length === 0) return null;
        const index = list.findIndex(
          (item) => item.id === currentIdRef.current,
        );
        let target: number;
        if (index >= 0) target = index + delta;
        else if (currentIdRef.current === null)
          target = delta > 0 ? 0 : list.length - 1;
        else
          target = delta > 0 ? lastIndexRef.current : lastIndexRef.current - 1;
        if (target < 0 || target >= list.length) {
          if (!wrap) return null;
          target = (target + list.length) % list.length;
        }
        return list[target];
      },
      [],
    );

    useImperativeHandle(
      ref,
      () => ({ neighbor, items: () => itemsRef.current }),
      [neighbor],
    );

    /** Starts a track; from here the playlist continues inside the folder on screen. */
    const playFrom = (track: Track) => {
      scopeRef.current = activeFolder;
      props.onPlay(track);
    };

    const step = (delta: 1 | -1) => {
      if (scopeRef.current !== activeFolder) {
        scopeRef.current = activeFolder;
        lastIndexRef.current = 0;
      }
      const track = neighbor(delta, true);
      if (track) props.onPlay(track);
    };

    const addPlaylist = useCallback(
      async (raw: string) => {
        const playlistId = parsePlaylistId(raw);
        if (!playlistId) return false;
        setMessage(null);
        setBusy(true);
        try {
          const result = await api.playlistItems(raw);
          if (!result || !result.items || result.items.length === 0) {
            return false;
          }
          const known = new Set(itemsRef.current.map((item) => item.videoId));
          const fresh = result.items
            .filter((item) => !known.has(item.videoId))
            .map((item) => ({
              ...makeTrack(item.videoId, {
                title: item.title,
                authorName: item.authorName,
                thumbnailUrl: item.thumbnailUrl,
              }),
              folder: activeFolder ?? "",
            }));
          if (fresh.length === 0) {
            setMessage(
              "All videos from this playlist are already in the queue.",
            );
            return true;
          }
          setItems((prev) => [...prev, ...fresh]);
          setInput("");
          return true;
        } catch (error) {
          return false;
        } finally {
          setBusy(false);
        }
      },
      [activeFolder],
    );

    const addVideo = useCallback(
      async (raw: string) => {
        const videoId = parseVideoId(raw);
        if (!videoId) return false;
        setMessage(null);
        setBusy(true);
        const track = { ...makeTrack(videoId), folder: activeFolder ?? "" };
        try {
          const meta = await api.videoMeta(watchUrl(videoId));
          if (meta) {
            track.title = meta.title || track.title;
            track.authorName = meta.authorName || "";
            track.thumbnailUrl = meta.thumbnailUrl || track.thumbnailUrl;
          }
        } catch {
          /* use fallback title */
        } finally {
          setBusy(false);
        }
        setItems((prev) => [...prev, track]);
        setInput("");
        return true;
      },
      [activeFolder],
    );

    /** TikTok: the backend resolves the link (short links too) and starts the download. */
    const addTikTok = useCallback(
      async (raw: string) => {
        setMessage(null);
        setBusy(true);
        try {
          const meta = await api.tiktokMeta(raw);
          if (itemsRef.current.some((item) => item.videoId === meta.videoId)) {
            setMessage("This TikTok video is already in the playlist.");
          } else {
            const track = {
              ...makeTrack(meta.videoId, meta),
              folder: activeFolder ?? "",
            };
            setItems((prev) => [...prev, track]);
          }
          setInput("");
        } catch (error) {
          setMessage(String(error));
        } finally {
          setBusy(false);
        }
      },
      [activeFolder],
    );

    // Smart URL processor: Handles TikTok links, single videos, playlists, and watch?v=...&list=... links
    const submit = useCallback(
      async (raw?: string) => {
        const value = (raw ?? input).trim();
        if (!value) return;
        setMessage(null);

        if (isTikTokLink(value)) {
          await addTikTok(value);
          return;
        }

        // 1. If it has a video id, prioritize adding the single video immediately
        //    (especially for URLs like watch?v=ABC&list=RD...)
        const videoId = parseVideoId(value);
        const isPurePlaylist =
          value.includes("/playlist") || (parsePlaylistId(value) && !videoId);

        if (isPurePlaylist) {
          const ok = await addPlaylist(value);
          if (!ok) {
            // If playlist fails, check if single video can be extracted
            if (videoId) {
              await addVideo(value);
            } else {
              setMessage("Could not load YouTube playlist.");
            }
          }
          return;
        }

        if (videoId) {
          await addVideo(value);
          return;
        }

        if (parsePlaylistId(value)) {
          const ok = await addPlaylist(value);
          if (!ok) setMessage("Could not load YouTube playlist.");
          return;
        }

        setMessage("Paste a YouTube or TikTok video, or a YouTube playlist URL.");
      },
      [addPlaylist, addTikTok, addVideo, input],
    );

    // Direct paste handler: automatically triggers addition without having to click Add
    const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
      const raw = event.clipboardData.getData("text/plain").trim();
      if (
        raw &&
        (isTikTokLink(raw) || parseVideoId(raw) || parsePlaylistId(raw))
      ) {
        event.preventDefault();
        setInput("");
        void submit(raw);
      }
    };

    /** Swaps a row with its neighbour on screen, which in a folder is not always the next row of the whole list. */
    const move = (id: string, delta: 1 | -1) => {
      const at = visible.findIndex((item) => item.id === id);
      const other = at < 0 ? undefined : visible[at + delta];
      if (!other) return;
      setItems((prev) => {
        const a = prev.findIndex((item) => item.id === id);
        const b = prev.findIndex((item) => item.id === other.id);
        if (a < 0 || b < 0) return prev;
        const next = prev.slice();
        [next[a], next[b]] = [next[b], next[a]];
        return next;
      });
    };

    const remove = (id: string) => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    };

    const setStart = (id: string, seconds: number) => {
      setItems((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, startSeconds: seconds } : item,
        ),
      );
    };

    const setFolder = (id: string, folder: string) => {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, folder } : item)),
      );
    };

    const selectFolder = (name: string | null) => {
      setActiveFolder(name);
      setConfirmDelete(false);
    };

    const newName = folderName.trim();
    const nameFree = newName !== "" && !folders.includes(newName);

    const createFolder = () => {
      if (!nameFree) return;
      setFolders((prev) => [...prev, newName]);
      selectFolder(newName);
      setFolderName("");
    };

    const renameFolder = () => {
      if (activeFolder === null || !nameFree) return;
      setFolders((prev) =>
        prev.map((name) => (name === activeFolder ? newName : name)),
      );
      setItems((prev) =>
        prev.map((item) =>
          item.folder === activeFolder ? { ...item, folder: newName } : item,
        ),
      );
      if (scopeRef.current === activeFolder) scopeRef.current = newName;
      selectFolder(newName);
      setFolderName("");
    };

    /** Deletes the folder only: its tracks stay in the playlist, unfiled. */
    const deleteFolder = () => {
      if (activeFolder === null) return;
      if (!confirmDelete) {
        setConfirmDelete(true);
        return;
      }
      setFolders((prev) => prev.filter((name) => name !== activeFolder));
      setItems((prev) =>
        prev.map((item) =>
          item.folder === activeFolder ? { ...item, folder: "" } : item,
        ),
      );
      if (scopeRef.current === activeFolder) scopeRef.current = null;
      selectFolder(null);
    };

    const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      const node = listRef.current;
      if (!node) return;
      dragRef.current = {
        startY: event.clientY,
        startHeight: node.getBoundingClientRect().height,
      };

      const onMove = (moveEvent: PointerEvent) => {
        const state = dragRef.current;
        if (!state) return;
        const next = clampHeight(
          state.startHeight + (moveEvent.clientY - state.startY),
        );
        setHeight(next);
        try {
          localStorage.setItem(HEIGHT_KEY, String(next));
        } catch {
          /* storage blocked */
        }
      };
      const onUp = () => {
        dragRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

    const resetHeight = () => {
      setHeight(null);
      try {
        localStorage.removeItem(HEIGHT_KEY);
      } catch {
        /* storage blocked */
      }
    };

    return (
      <div
        ref={listRef}
        className="flex h-[clamp(15rem,42vh,30rem)] min-h-[13rem] flex-col"
        style={height !== null ? { height } : undefined}
      >
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-cyan-950/70 bg-slate-900/60 shadow-lg">
          <aside
            aria-label="Folders"
            className="flex w-40 shrink-0 flex-col border-r border-cyan-950/70 bg-slate-950/60 lg:w-52"
          >
            <h2 className="shrink-0 border-b border-cyan-950/70 px-2 py-1.5 text-[10px] font-bold tracking-[0.3em] text-cyan-400">
              FOLDERS
            </h2>
            <ul className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
              <FolderRow
                label="All tracks"
                count={items.length}
                active={activeFolder === null}
                dropTitle="Drop a track here to take it out of its folder"
                dragged={draggedRef}
                onSelect={() => selectFolder(null)}
                onDropTrack={(id) => setFolder(id, "")}
              />
              {folders.map((name) => (
                <FolderRow
                  key={name}
                  label={name}
                  count={inFolder(items, name).length}
                  active={activeFolder === name}
                  dropTitle={`Drop a track here to file it under ${name}`}
                  dragged={draggedRef}
                  onSelect={() => selectFolder(name)}
                  onDropTrack={(id) => setFolder(id, name)}
                />
              ))}
            </ul>
            <div className="shrink-0 space-y-1 border-t border-cyan-950/70 p-1.5">
              <input
                type="text"
                value={folderName}
                maxLength={40}
                onChange={(event) => setFolderName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") createFolder();
                }}
                aria-label="Folder name"
                placeholder="Folder name"
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={createFolder}
                  disabled={!nameFree}
                  title="Create a folder with this name"
                  className={`${FOLDER_BUTTON} ${FOLDER_BUTTON_IDLE}`}
                >
                  New
                </button>
                <button
                  type="button"
                  onClick={renameFolder}
                  disabled={activeFolder === null || !nameFree}
                  title="Give the selected folder this name"
                  className={`${FOLDER_BUTTON} ${FOLDER_BUTTON_IDLE}`}
                >
                  Rename
                </button>
                <button
                  type="button"
                  onClick={deleteFolder}
                  disabled={activeFolder === null}
                  title="Delete the selected folder. Its tracks stay in the playlist."
                  className={`${FOLDER_BUTTON} ${
                    confirmDelete
                      ? "border-rose-500 bg-rose-950/60 text-rose-200"
                      : FOLDER_BUTTON_IDLE
                  }`}
                >
                  {confirmDelete ? "Sure?" : "Delete"}
                </button>
              </div>
            </div>
          </aside>

          <section
            aria-label="Tracks"
            className="flex min-w-0 flex-1 flex-col p-2"
          >
            <div className="mb-1.5 flex shrink-0 flex-wrap items-center gap-1.5">
              <h2 className="max-w-[14rem] truncate text-xs font-bold tracking-wider text-cyan-300">
                {activeFolder ?? "All tracks"}
              </h2>
              <span className="rounded border border-cyan-900/50 bg-slate-950 px-1.5 font-mono text-[9px] text-cyan-300/80">
                {visible.length}
              </span>
              <button
                type="button"
                disabled={visible.length === 0}
                onClick={() => playFrom(visible[0])}
                title="Play this list from its first track"
                className="rounded-lg bg-gradient-to-r from-sky-600 to-cyan-600 px-3 py-1 text-[11px] font-bold text-white shadow-md transition hover:from-sky-500 hover:to-cyan-500 disabled:opacity-40"
              >
                ▶ Play all
              </button>
              <button
                type="button"
                disabled={visible.length === 0}
                onClick={() => step(-1)}
                title="Previous track"
                aria-label="Previous track"
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-cyan-500 hover:text-cyan-200 disabled:opacity-40"
              >
                ⏮
              </button>
              <button
                type="button"
                disabled={visible.length === 0}
                onClick={() => step(1)}
                title="Next track"
                aria-label="Next track"
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-cyan-500 hover:text-cyan-200 disabled:opacity-40"
              >
                ⏭
              </button>
              <button
                type="button"
                aria-pressed={props.repeat}
                onClick={() => props.onRepeatChange(!props.repeat)}
                title="When the last track ends, start again from the first"
                className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                  props.repeat
                    ? "border-cyan-300 bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.5)]"
                    : "border-slate-700 bg-slate-900 text-slate-400 hover:border-cyan-500 hover:text-cyan-200"
                }`}
              >
                Repeat {props.repeat ? "on" : "off"}
              </button>
              <span className="text-[10px] text-slate-500">
                {visibleIndex >= 0
                  ? `Track ${visibleIndex + 1} of ${visible.length} · continues automatically`
                  : "Press ▶ on a row, or drag it onto the deck or a folder"}
              </span>
            </div>

            <div className="mb-1.5 flex shrink-0 gap-1.5">
              <input
                type="text"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onPaste={handlePaste}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !busy) void submit();
                }}
                placeholder={`Paste a YouTube or TikTok URL, or a YouTube playlist, to add it to ${activeFolder ?? "the playlist"}`}
                aria-label="YouTube or TikTok URL, or YouTube playlist, to add"
                disabled={busy}
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
              />
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy}
                className="shrink-0 rounded-lg bg-gradient-to-r from-sky-600 to-cyan-600 px-3 py-1 text-xs font-semibold text-white shadow-md hover:from-sky-500 hover:to-cyan-500 disabled:opacity-50"
              >
                {busy ? "…" : "Add"}
              </button>
            </div>

            {message ? (
              <p className="mb-1 shrink-0 text-[10px] text-rose-400">
                {message}
              </p>
            ) : null}

            <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-lg border border-slate-800/80 bg-slate-950/40">
              {/* The row controls carry their own labels, so the visual header is hidden from screen readers. */}
              <div
                aria-hidden
                className={`${ROW_GRID} sticky top-0 z-10 border-b border-cyan-950 bg-slate-900 py-1 text-[9px] font-bold uppercase tracking-wider text-slate-400`}
              >
                <span className="text-right">#</span>
                <span />
                <span>Title</span>
                <span className="hidden md:block">Artist</span>
                <span>Start</span>
                <span className="hidden md:block">Folder</span>
                <span />
              </div>
              {visible.length === 0 ? (
                <p className="px-3 py-6 text-center text-[10px] text-slate-500">
                  {items.length === 0
                    ? "Playlist empty: paste a song or playlist link above."
                    : "This folder is empty: paste a link above, or drag a track onto the folder name."}
                </p>
              ) : (
                <ul>
                  {visible.map((item, index) => (
                    <PlaylistRow
                      key={item.id}
                      item={item}
                      index={index}
                      total={visible.length}
                      folders={folders}
                      onMove={move}
                      onRemove={remove}
                      onStart={setStart}
                      onFolder={setFolder}
                      onDrag={(id) => {
                        draggedRef.current = id;
                      }}
                      current={item.id === props.currentId}
                      playing={props.playing}
                      onPlay={playFrom}
                    />
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>

        <button
          type="button"
          role="separator"
          aria-orientation="horizontal"
          aria-valuemin={MIN_HEIGHT}
          aria-valuemax={MAX_HEIGHT}
          aria-valuenow={height ?? undefined}
          aria-label="Drag down to grow playlist, drag up to shrink"
          title="Drag to resize playlist. Double-click to reset."
          onPointerDown={startResize}
          onDoubleClick={resetHeight}
          className="mx-auto mt-1 flex h-4 w-14 shrink-0 cursor-ns-resize touch-none items-center justify-center gap-0.5 rounded-full border border-cyan-900/60 bg-slate-900/90 px-2 shadow-[0_2px_10px_rgba(0,0,0,0.5)] transition hover:border-cyan-400/80 hover:bg-slate-800"
        >
          <span
            className="block h-0.5 w-5 rounded-full bg-cyan-500/60"
            aria-hidden
          />
          <span
            className="block h-0.5 w-5 rounded-full bg-cyan-500/60"
            aria-hidden
          />
        </button>
      </div>
    );
  },
);

function FolderRow(props: {
  label: string;
  count: number;
  active: boolean;
  dropTitle: string;
  dragged: { current: string | null };
  onSelect: () => void;
  onDropTrack: (id: string) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-current={props.active ? "true" : undefined}
        title={props.dropTitle}
        onClick={props.onSelect}
        onDragOver={(event) => {
          if (!props.dragged.current) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          if (props.dragged.current) props.onDropTrack(props.dragged.current);
        }}
        className={`flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] transition ${
          over
            ? "bg-cyan-500/30 text-white"
            : props.active
              ? "bg-cyan-950/80 font-bold text-cyan-200 shadow-[inset_3px_0_0_#22d3ee]"
              : "text-slate-300 hover:bg-slate-800/70"
        }`}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden
          className="shrink-0 text-cyan-500/80"
        >
          <path d="M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V6z" />
        </svg>
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
        <span className="shrink-0 font-mono text-[9px] tabular-nums text-slate-500">
          {props.count}
        </span>
      </button>
    </li>
  );
}

function PlaylistRow(props: {
  item: Track;
  index: number;
  total: number;
  folders: string[];
  onMove: (id: string, delta: 1 | -1) => void;
  onRemove: (id: string) => void;
  onStart: (id: string, seconds: number) => void;
  onFolder: (id: string, folder: string) => void;
  onDrag: (id: string | null) => void;
  current: boolean;
  playing: boolean;
  onPlay: (track: Track) => void;
}) {
  const { item, index } = props;
  return (
    <li
      draggable
      title="Drag onto the deck or onto a folder"
      aria-current={props.current ? "true" : undefined}
      onDragEnd={() => props.onDrag(null)}
      onDragStart={(event) => {
        props.onDrag(item.id);
        event.dataTransfer.effectAllowed = "copyMove";
        event.dataTransfer.setData(
          "application/x-djx-track",
          JSON.stringify(item),
        );
        event.dataTransfer.setData(
          "text/uri-list",
          item.videoId ? sourceUrl(item.videoId) : "",
        );
      }}
      className={`${ROW_GRID} cursor-grab border-b border-slate-800/60 py-1 text-slate-300 active:cursor-grabbing ${
        props.current
          ? "bg-cyan-950/60 shadow-[inset_3px_0_0_#22d3ee]"
          : "odd:bg-slate-950/50 even:bg-slate-900/30 hover:bg-slate-800/60"
      }`}
    >
      <span className="text-right font-mono text-[10px] tabular-nums text-cyan-500/70">
        {index + 1}
      </span>
      {item.thumbnailUrl ? (
        <img
          src={item.thumbnailUrl}
          alt=""
          loading="lazy"
          draggable={false}
          className="h-7 w-12 rounded bg-black object-cover"
        />
      ) : (
        <span className="h-7 w-12 rounded bg-slate-900" aria-hidden />
      )}
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-xs font-medium leading-tight text-slate-100">
          {props.current ? (
            <span className="shrink-0 rounded bg-cyan-400 px-1 text-[8px] font-black uppercase tracking-wider text-slate-950">
              {props.playing ? "Playing" : "On deck"}
            </span>
          ) : null}
          <span className="truncate">{item.title}</span>
        </p>
        {item.authorName ? (
          <p className="truncate text-[10px] text-cyan-400/80 md:hidden">
            {item.authorName}
          </p>
        ) : null}
      </div>
      <span className="hidden truncate text-[11px] text-cyan-400/80 md:block">
        {item.authorName}
      </span>
      <StartField
        seconds={item.startSeconds}
        onCommit={(seconds) => props.onStart(item.id, seconds)}
      />
      <select
        value={item.folder}
        onChange={(event) => props.onFolder(item.id, event.target.value)}
        aria-label={`Folder for ${item.title}`}
        className="hidden w-full min-w-0 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[10px] text-slate-200 focus:border-cyan-400 focus:outline-none md:block"
      >
        <option value="">No folder</option>
        {props.folders.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <div className="flex gap-1">
        <button
          type="button"
          title="Play this track; the playlist continues from here"
          aria-label={`Play ${item.title}`}
          onClick={() => props.onPlay(item)}
          className={`${ROW_BUTTON} border-sky-600/80 bg-sky-950/60 font-bold text-sky-200 hover:border-sky-400 hover:bg-sky-900/80`}
        >
          ▶
        </button>
        <button
          type="button"
          title="Move up"
          aria-label={`Move ${item.title} up`}
          onClick={() => props.onMove(item.id, -1)}
          disabled={index === 0}
          className={`${ROW_BUTTON} ${ROW_BUTTON_IDLE}`}
        >
          ↑
        </button>
        <button
          type="button"
          title="Move down"
          aria-label={`Move ${item.title} down`}
          onClick={() => props.onMove(item.id, 1)}
          disabled={index === props.total - 1}
          className={`${ROW_BUTTON} ${ROW_BUTTON_IDLE}`}
        >
          ↓
        </button>
        <button
          type="button"
          title="Remove"
          aria-label={`Remove ${item.title}`}
          onClick={() => props.onRemove(item.id)}
          className={`${ROW_BUTTON} border-slate-700 bg-slate-900 text-rose-400 hover:bg-rose-950/60`}
        >
          ×
        </button>
      </div>
    </li>
  );
}

function StartField(props: {
  seconds: number;
  onCommit: (seconds: number) => void;
}) {
  const [text, setText] = useState(() => formatLongClock(props.seconds));

  useEffect(() => {
    setText(formatLongClock(props.seconds));
  }, [props.seconds]);

  return (
    <input
      type="text"
      aria-label="Start time"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        const parsed = parseClock(text);
        if (parsed !== null) {
          props.onCommit(parsed);
          setText(formatLongClock(parsed));
          return;
        }
        setText(formatLongClock(props.seconds));
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
      }}
      placeholder="0:00"
      className="w-full min-w-0 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
    />
  );
}
