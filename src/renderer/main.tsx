import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import type { FileEntry, Listing, ListingViewMode } from '../shared/types.js';
import { profileTarget, type SshProfile } from '../shared/ssh.js';
import { FavouritesControl } from './favourites-control.js';
import { EMPTY_FAVOURITES, findFavourite, removeFavourite, toggleFavourite, type FavouriteDirectory, type FavouritePlace, type StoredFavouriteFile } from '../shared/favourites.js';
import { shouldPrompt, type UpdateState } from '../shared/update.js';
import { localBreadcrumbs, localChildPath, localParentPath } from '../shared/local-paths.js';
import { UpdateControl } from './update-control.js';
import { UpdatePrompt } from './update-prompt.js';
import { loadStoredUpdateSettings, storeUpdateSettings, type UpdateSettings } from './update-settings.js';
import { ThemeControl } from './theme-control.js';
import { applyThemeToDocument, loadStoredTheme, storeTheme } from './theme-settings.js';
import type { Theme } from './themes.js';
import './styles.css';

const THUMB_EXTENSIONS = new Set(['jpg','jpeg','png','gif','webp','bmp','ico']);
function fileExtension(name: string): string { const base = name.split(/[\\/]/).pop() ?? name; const dot = base.lastIndexOf('.'); if (dot <= 0 || dot === base.length - 1) return ''; return base.slice(dot + 1).toLowerCase(); }
function isThumbnailCandidate(name: string, size: number, kind: 'file'|'directory'|'symlink'): boolean { if (kind !== 'file') return false; if (size <= 0 || size > 8 * 1024 * 1024) return false; return THUMB_EXTENSIONS.has(fileExtension(name)); }

const MIN_VIEW_SCALE = 0.5;
const MAX_VIEW_SCALE = 2.5;
function clampViewScale(value: number): number { return Math.min(MAX_VIEW_SCALE, Math.max(MIN_VIEW_SCALE, value)); }

/** Document glyph with a link badge — used wherever a symlink needs to look distinct from a plain file. */
function SymlinkIcon({ className = 'w-4 h-4', style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <span className={`relative inline-flex flex-shrink-0 ${className}`} style={style} title="Symbolic link" aria-label="Symbolic link">
      <svg className="w-full h-full text-theme-fg-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      </svg>
      <svg className="absolute -right-0.5 -bottom-0.5 w-[55%] h-[55%] text-theme-cyan drop-shadow-[0_0_1px_var(--surface-0)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" />
      </svg>
    </span>
  );
}

type EntrySortKey = 'name' | 'modified' | 'size';
type EntrySort = { key: EntrySortKey; direction: 1 | -1 };

function sortFileEntries(entries: FileEntry[], sort: EntrySort): FileEntry[] {
  return entries.slice().sort((a, b) => {
    const directoryOrder = (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1);
    if (sort.key === 'name') {
      if (directoryOrder) return sort.direction * directoryOrder;
      return sort.direction * a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    if (sort.key === 'size') {
      if (directoryOrder) return sort.direction * directoryOrder;
      const bySize = a.size - b.size;
      return sort.direction * (bySize || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    }
    const byDate = (a.modified ?? '').localeCompare(b.modified ?? '');
    return sort.direction * (byDate || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  });
}

function SortGlyph({ active, direction }: { active: boolean; direction: 1 | -1 }) {
  return (
    <span className="inline-flex flex-col -space-y-1 ml-0.5 align-middle">
      <svg className={`w-3 h-3 ${active && direction === 1 ? 'text-theme-accent' : 'text-theme-fg-4'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M5 15l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg>
      <svg className={`w-3 h-3 ${active && direction === -1 ? 'text-theme-accent' : 'text-theme-fg-4'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg>
    </span>
  );
}

function remoteBreadcrumbTargets(path: string): { label: string; path: string }[] {
  const absolute = path.startsWith('/');
  const parts = path.split('/').filter(Boolean);
  return parts.map((label, index) => ({
    label,
    path: `${absolute ? '/' : ''}${parts.slice(0, index + 1).join('/')}`,
  }));
}

function localBreadcrumbTargets(path: string): { label: string; path: string }[] {
  return localBreadcrumbs(path);
}

function isWindowsDriveLabel(label: string): boolean {
  return /^[A-Za-z]:$/.test(label);
}

function LocalDriveMenu({ currentRoot, onSelect }: { currentRoot: string; onSelect: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const [drives, setDrives] = useState<string[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const normalizedCurrent = currentRoot.replace(/[\\/]+$/, '').toUpperCase() + '\\';

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void window.sftp.listDrives()
      .then(list => { if (!cancelled) setDrives(list); })
      .catch(() => { if (!cancelled) setDrives([]); });
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => {
      cancelled = true;
      document.removeEventListener('mousedown', onDoc);
    };
  }, [open]);

  return (
    <div className="relative inline-flex" ref={rootRef}>
      <button
        type="button"
        className="p-0.5 rounded text-theme-fg-4 hover:text-theme-accent hover:bg-app-cardActive/80 transition-colors"
        title="Change drive"
        aria-label="Change drive"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg>
      </button>
      {open && (
        <ul className="absolute left-0 top-full mt-1 z-50 min-w-[4.5rem] max-h-56 overflow-y-auto rounded-md border border-app-border bg-app-card shadow-xl py-1" role="listbox">
          {drives.length === 0 ? (
            <li className="px-3 py-1.5 text-[11px] text-theme-fg-4">No drives</li>
          ) : drives.map(drive => {
            const active = drive.replace(/[\\/]+$/, '').toUpperCase() + '\\' === normalizedCurrent;
            return (
              <li key={drive} role="option" aria-selected={active}>
                <button
                  type="button"
                  className={`w-full text-left px-3 py-1 text-[11px] font-mono transition-colors ${active ? 'bg-app-selected text-theme-accent' : 'text-theme-fg-2 hover:bg-app-cardActive hover:text-theme-accent'}`}
                  onClick={() => { onSelect(drive); setOpen(false); }}
                >
                  {drive.replace(/\\$/, '')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RefreshIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  );
}

/** Matches ZeroGTerm SFTP pane folder-plus (stroke outline). */
function FolderPlusIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5A1.5 1.5 0 0 1 17.5 19h-13A1.5 1.5 0 0 1 3 17.5z" />
      <path d="M11 11v5M8.5 13.5h5" />
    </svg>
  );
}

function DirectoryPathBar({
  path,
  onNavigate,
  pathInputLabel,
  children,
}: {
  path: string;
  onNavigate: (path: string) => void;
  pathInputLabel: string;
  children?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(path);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(path);
  }, [path]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const commit = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== path) onNavigate(trimmed);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        className="flex-1 min-w-0 text-xs font-mono bg-app-base px-2 py-1 rounded border border-theme-accent/60 text-theme-fg-1 focus:outline-none focus:ring-1 focus:ring-theme-accent"
        value={draft}
        aria-label={pathInputLabel}
        placeholder="/home/Stephen/Documents"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') {
            setDraft(path);
            setEditing(false);
          }
        }}
        onBlur={commit}
      />
    );
  }

  return (
    <div className="flex items-center gap-1 flex-1 min-w-0">
      <div
        className="flex items-center space-x-1 text-xs font-mono bg-app-card/80 px-2 py-1 rounded border border-app-borderSubtle/80 text-theme-fg-2 flex-1 min-w-0 min-h-[1.75rem] overflow-hidden"
        title={`${path}\nDouble-click or use the edit button to type or paste a path`}
        onDoubleClick={() => setEditing(true)}
      >
        {children ?? <span className="truncate text-theme-fg-1">{path}</span>}
      </div>
      <button
        type="button"
        className="p-1 rounded text-theme-fg-4 hover:text-theme-accent hover:bg-app-cardActive/80 transition-colors flex-shrink-0"
        title="Type or paste a path"
        aria-label="Edit path"
        onClick={() => setEditing(true)}
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path d="M11 4H6a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2v-5M18.5 2.5a2.121 2.121 0 113 3L12 15l-4 1 1-4 9.5-9.5z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
        </svg>
      </button>
    </div>
  );
}

// React registers wheel listeners as passive, so preventDefault() must come from a native listener.
function useCtrlWheelZoom(scale: number, onChange: (next: number) => void, enabled = true) {
  const ref = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (!enabled || !event.ctrlKey) return;
      event.preventDefault();
      const next = clampViewScale(scaleRef.current * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
      scaleRef.current = next;
      onChange(next);
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [onChange, enabled]);
  return ref;
}

const thumbCache = new Map<string, string | null>();
// Each remote thumbnail costs a fresh SFTP session, so cap how many run at once.
const THUMB_CONCURRENCY = 3;
let activeThumbLoads = 0;
interface ThumbWaiter { scope: string; epoch: number; resolve: (granted: boolean) => void }
const thumbQueue: ThumbWaiter[] = [];
// A scope identifies the directory a thumbnail belongs to. Bumping its epoch when
// the pane leaves that directory abandons queued and in-flight fetches for it.
const thumbEpochs = new Map<string, number>();

function thumbScopeKey(isLocal: boolean, target: string, path: string): string {
  return isLocal ? `local:${path}` : `remote:${target}:${path}`;
}

function thumbEpoch(scope: string): number { return thumbEpochs.get(scope) ?? 0; }

function acquireThumbSlot(scope: string, epoch: number): Promise<boolean> {
  if (epoch !== thumbEpoch(scope)) return Promise.resolve(false);
  if (activeThumbLoads < THUMB_CONCURRENCY) {
    activeThumbLoads += 1;
    return Promise.resolve(true);
  }
  return new Promise(resolve => { thumbQueue.push({ scope, epoch, resolve }); });
}

function releaseThumbSlot(): void {
  activeThumbLoads = Math.max(0, activeThumbLoads - 1);
  while (thumbQueue.length) {
    const waiter = thumbQueue.shift() as ThumbWaiter;
    if (waiter.epoch !== thumbEpoch(waiter.scope)) { waiter.resolve(false); continue; }
    activeThumbLoads += 1;
    waiter.resolve(true);
    return;
  }
}

function cancelThumbScope(scope: string): void {
  thumbEpochs.set(scope, thumbEpoch(scope) + 1);
  for (let i = thumbQueue.length - 1; i >= 0; i -= 1) {
    const waiter = thumbQueue[i];
    if (waiter.scope !== scope) continue;
    thumbQueue.splice(i, 1);
    waiter.resolve(false);
  }
  void window.sftp?.cancelThumbnails?.(scope);
  if (scope.startsWith('remote:')) resetThumbBatch();
}

// One steady banner for a directory's remote thumbnails. Per-file SFTP progress
// used to mount/unmount the banner for every image, shifting the grid up and
// down; this keeps a single bar visible until the whole batch is processed.
// Loads are keyed by scope+epoch so a fetch abandoned by navigation can never
// decrement the next directory's batch.
let thumbBatchKey = '';
let thumbBatchPending = 0;
let thumbBatchDone = 0;
let thumbBatchSnapshot = { active: false, done: 0, total: 0 };
const thumbBatchSubs = new Set<() => void>();
function publishThumbBatch(): void {
  thumbBatchSnapshot = { active: thumbBatchPending > 0, done: thumbBatchDone, total: thumbBatchDone + thumbBatchPending };
  thumbBatchSubs.forEach(fn => fn());
}
function subscribeThumbBatch(fn: () => void): () => void { thumbBatchSubs.add(fn); return () => { thumbBatchSubs.delete(fn); }; }
function getThumbBatch() { return thumbBatchSnapshot; }
function beginThumbBatch(scope: string, epoch: number): void {
  const key = `${scope}:${epoch}`;
  if (key !== thumbBatchKey) { thumbBatchKey = key; thumbBatchPending = 0; thumbBatchDone = 0; }
  thumbBatchPending += 1;
  publishThumbBatch();
}
function endThumbBatch(scope: string, epoch: number): void {
  if (`${scope}:${epoch}` !== thumbBatchKey) return;
  thumbBatchPending = Math.max(0, thumbBatchPending - 1);
  thumbBatchDone += 1;
  publishThumbBatch();
}
function resetThumbBatch(): void { thumbBatchKey = ''; thumbBatchPending = 0; thumbBatchDone = 0; publishThumbBatch(); }

function listingChildPath(base: string, name: string): string {
  return localChildPath(base, name);
}

function EntryThumbnail(props: {
  entry: FileEntry;
  path: string;
  isLocal: boolean;
  target?: string;
  cacheDir: string;
  scope: string;
  edge: number;
  fallbackIcon: string;
}) {
  const { entry, path, isLocal, target, cacheDir, scope, edge } = props;
  const eligible = isThumbnailCandidate(entry.name, entry.size, entry.kind);
  const fullPath = listingChildPath(path, entry.name);
  const cacheKey = isLocal ? `local:${fullPath}` : `${target || 'remote'}:${fullPath}`;
  const [src, setSrc] = useState<string | null>(() => eligible ? (thumbCache.get(cacheKey) ?? null) : null);
  const [failed, setFailed] = useState(() => eligible && thumbCache.get(cacheKey) === null);

  useEffect(() => {
    if (!eligible || failed) return;
    const cached = thumbCache.get(cacheKey);
    if (cached !== undefined) {
      setSrc(cached);
      setFailed(cached === null);
      return;
    }
    let cancelled = false;
    const epoch = thumbEpoch(scope);
    // Remote thumbnails share one batch banner; register this file so the bar
    // stays up until every image in the directory has been processed.
    const batched = !isLocal;
    if (batched) beginThumbBatch(scope, epoch);
    const load = async (): Promise<string | null> => {
      if (!(await acquireThumbSlot(scope, epoch))) return null;
      try {
        const api = window.sftp;
        if (isLocal) {
          if (typeof api.localThumbnail !== 'function') return null;
          return (await api.localThumbnail(fullPath))?.dataUrl ?? null;
        }
        if (typeof api.downloadThumbnail !== 'function') return null;
        return (await api.downloadThumbnail(target || '', fullPath, cacheDir, scope))?.dataUrl ?? null;
      } catch {
        return null;
      } finally {
        releaseThumbSlot();
      }
    };
    void load().then((next) => {
      if (batched) endThumbBatch(scope, epoch);
      // An abandoned fetch reports null because its SFTP session was killed, so
      // never remember that as a permanent failure for this file.
      const abandoned = cancelled || epoch !== thumbEpoch(scope);
      if (next !== null || !abandoned) thumbCache.set(cacheKey, next);
      if (abandoned) return;
      setSrc(next);
      setFailed(next === null);
    });
    return () => { cancelled = true; };
  }, [eligible, failed, isLocal, cacheKey, target, fullPath, cacheDir, scope]);

  if (src) {
    return <img className="tile-thumb" src={src} alt="" width={edge} height={edge} draggable={false} />;
  }
  return (
    <span className="tile-fallback" style={{ width: edge, height: edge }}>
      <svg className="w-full h-full text-theme-fg-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
    </span>
  );
}

const isHidden = (name: string) => name.startsWith('.');

function ViewModeToggle({ mode, onChange }: { mode: ListingViewMode; onChange: (mode: ListingViewMode) => void }) {
  const options: Array<{ mode: ListingViewMode; label: string; icon: React.ReactNode }> = [
    {
      mode: 'details',
      label: 'Details',
      icon: (
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
        </svg>
      ),
    },
    {
      mode: 'icons',
      label: 'Icons',
      icon: (
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path d="M5.5 4h3A1.5 1.5 0 0110 5.5v3A1.5 1.5 0 018.5 10h-3A1.5 1.5 0 014 8.5v-3A1.5 1.5 0 015.5 4zM15.5 4h3A1.5 1.5 0 0120 5.5v3a1.5 1.5 0 01-1.5 1.5h-3A1.5 1.5 0 0114 8.5v-3A1.5 1.5 0 0115.5 4zM5.5 14h3A1.5 1.5 0 0110 15.5v3A1.5 1.5 0 018.5 20h-3A1.5 1.5 0 014 18.5v-3A1.5 1.5 0 015.5 14zM15.5 14h3a1.5 1.5 0 011.5 1.5v3a1.5 1.5 0 01-1.5 1.5h-3a1.5 1.5 0 01-1.5-1.5v-3a1.5 1.5 0 011.5-1.5z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
        </svg>
      ),
    },
    {
      mode: 'thumbnails',
      label: 'Thumbnails',
      icon: (
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <rect x="4" y="4" width="16" height="16" rx="1.5" strokeLinejoin="round" strokeWidth="2"></rect>
          <path d="M4.5 16.5l4.4-4.4a1 1 0 011.4 0l3.9 3.9m0 0l1.5-1.5a1 1 0 011.4 0l2.4 2.4" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
          <circle cx="9.25" cy="9.25" r="1.25" strokeWidth="2"></circle>
        </svg>
      ),
    },
  ];

  return (
    <>
      {options.map(option => (
        <button
          key={option.mode}
          className={`p-1 rounded ${mode === option.mode ? 'bg-theme-accent text-white' : 'text-theme-fg-2 hover:bg-app-cardActive'}`}
          title={option.label}
          aria-label={option.label}
          aria-pressed={mode === option.mode}
          onClick={() => onChange(option.mode)}
        >
          {option.icon}
        </button>
      ))}
    </>
  );
}

function FileRowLocal({ entry, selected, onSelect, onNavigate, showHidden, viewMode, viewScale }: {
  entry: FileEntry;
  selected: FileEntry[];
  onSelect: (entry: FileEntry, event: React.MouseEvent) => void;
  onNavigate: (entry: FileEntry) => void;
  showHidden: boolean;
  viewMode: ListingViewMode;
  viewScale: number;
}) {
  const isSelected = selected.some(item => item.name === entry.name);
  const handleClick = (e: React.MouseEvent) => onSelect(entry, e);
  const handleDoubleClick = () => {
    if (entry.kind === 'directory' || entry.kind === 'symlink' || entry.name === '..') {
      onNavigate(entry);
    }
  };

  const icon = entry.name === '..' ? (
    <svg className="w-4 h-4 text-theme-accent/80 group-hover:text-theme-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.kind === 'directory' ? (
    <svg className="w-4 h-4 text-theme-yellow flex-shrink-0" fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"></path></svg>
  ) : entry.kind === 'symlink' ? (
    <SymlinkIcon />
  ) : entry.name.endsWith('.json') || entry.name.includes('config') ? (
    <svg className="w-4 h-4 text-theme-yellow flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.name.endsWith('.pub') || entry.name.includes('ed25519') || entry.name.includes('rsa') ? (
    <svg className="w-4 h-4 text-theme-green flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : (
    <svg className="w-4 h-4 text-theme-fg-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  );

  return (
    <div className={`grid grid-cols-12 px-3 py-1.5 items-center hover:bg-app-rowHover cursor-pointer group ${isSelected ? 'row-selected' : ''}`} onClick={handleClick} onDoubleClick={handleDoubleClick}>
      <div className="col-span-6 flex items-center space-x-2 truncate">
        <input
          className="field-checkbox"
          type="checkbox"
          checked={isSelected}
          onChange={(e) => { e.stopPropagation(); onSelect(entry, e as any); }}
          onClick={(e) => e.stopPropagation()}
        />
        {icon}
        <span className={`text-theme-fg-1 group-hover:text-theme-accent font-sans truncate ${isSelected ? 'text-theme-accent font-medium' : ''}`}>{entry.name}</span>
      </div>
      <div className="col-span-2 text-right text-theme-fg-4 text-[11px]">
        {entry.kind === 'directory' || entry.name === '..' ? 'Folder' : entry.kind === 'symlink' ? 'Link' : entry.size ? `${entry.size} B` : '—'}
      </div>
      <div className="col-span-4 text-right text-theme-fg-3 text-[11px]">
        {entry.modified ? new Date(entry.modified).toLocaleString() : (entry.name === '..' ? 'Parent Directory' : '')}
      </div>
    </div>
  );
}

function FileRowRemote({ entry, selected, onSelect, onNavigate, showHidden, viewMode, viewScale }: {
  entry: FileEntry;
  selected: FileEntry[];
  onSelect: (entry: FileEntry, event: React.MouseEvent) => void;
  onNavigate: (entry: FileEntry) => void;
  showHidden: boolean;
  viewMode: ListingViewMode;
  viewScale: number;
}) {
  const isSelected = selected.some(item => item.name === entry.name);
  const handleClick = (e: React.MouseEvent) => onSelect(entry, e);
  const handleDoubleClick = () => {
    if (entry.kind === 'directory' || entry.kind === 'symlink' || entry.name === '..') {
      onNavigate(entry);
    }
  };

  const icon = entry.name === '..' ? (
    <svg className="w-4 h-4 text-theme-green/80 group-hover:text-theme-green" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.kind === 'directory' ? (
    <svg className="w-4 h-4 text-theme-yellow flex-shrink-0" fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"></path></svg>
  ) : entry.kind === 'symlink' ? (
    <SymlinkIcon />
  ) : entry.name === 'Dockerfile' ? (
    <svg className="w-4 h-4 text-theme-cyan flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.name.endsWith('.yml') || entry.name.endsWith('.yaml') ? (
    <svg className="w-4 h-4 text-theme-red flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.name.endsWith('.js') || entry.name.endsWith('.bundle.js') ? (
    <svg className="w-4 h-4 text-theme-yellow flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.name.endsWith('.tar.gz') || entry.name.endsWith('.zip') ? (
    <svg className="w-4 h-4 text-purple-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : entry.name.startsWith('.') ? (
    <svg className="w-4 h-4 text-theme-fg-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  ) : (
    <svg className="w-4 h-4 text-theme-fg-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
  );

  const perms = entry.mode
    || (entry.kind === 'symlink' ? 'lrwxrwxrwx'
      : entry.kind === 'directory' || entry.name === '..' ? 'drwxr-xr-x'
      : 'rw-r--r--');

  return (
    <div className={`grid grid-cols-12 px-3 py-1.5 items-center hover:bg-app-rowHover cursor-pointer group ${isSelected ? 'row-selected' : ''} ${entry.name.startsWith('.') ? 'bg-app-card/40' : ''}`} onClick={handleClick} onDoubleClick={handleDoubleClick}>
      <div className="col-span-5 flex items-center space-x-2 truncate">
        <input
          className="field-checkbox"
          type="checkbox"
          checked={isSelected}
          onChange={(e) => { e.stopPropagation(); onSelect(entry, e as any); }}
          onClick={(e) => e.stopPropagation()}
        />
        {icon}
        <span className={`text-theme-fg-1 group-hover:text-theme-green font-sans truncate ${isSelected ? 'text-theme-accent font-medium' : ''}`}>{entry.name}</span>
      </div>
      <div className="col-span-2 text-right text-theme-fg-4 text-[11px]">
        {entry.kind === 'directory' || entry.name === '..' ? 'Folder' : entry.kind === 'symlink' ? 'Link' : entry.size ? `${entry.size} B` : '—'}
      </div>
      <div className="col-span-2 text-center text-theme-fg-3 text-[11px]">
        {perms}
      </div>
      <div className="col-span-3 text-right text-theme-fg-3 text-[11px]">
        {entry.modified ? new Date(entry.modified).toLocaleString() : (entry.name === '..' ? 'Parent Directory' : '')}
      </div>
    </div>
  );
}

function PanelLocal({ listing, selected, showHidden, onSelect, onNavigate, onNavigatePath, onUp, onRefresh, onNewFolder, newFolderDisabled, onHome, homePath, viewMode, viewScale, onViewScaleChange, favouritesControl }: {
  listing: Listing | null;
  selected: FileEntry[];
  showHidden: boolean;
  onSelect: (entries: FileEntry[]) => void;
  onNavigate: (e: FileEntry) => void;
  onNavigatePath: (path: string) => void;
  onUp: () => void;
  onRefresh: () => void;
  onNewFolder: () => void;
  newFolderDisabled?: boolean;
  onHome: () => void;
  homePath: string;
  viewMode: ListingViewMode;
  viewScale: number;
  onViewScaleChange: (scale: number) => void;
  favouritesControl: React.ReactNode;
}) {
  const [sort, setSort] = useState<EntrySort>({ key: 'name', direction: 1 });
  const [anchor, setAnchor] = useState('');
  // Leaving a directory abandons its thumbnails so they stop downloading in the background.
  useEffect(() => {
    const path = listing?.path ?? '';
    if (!path) return;
    const scope = thumbScopeKey(true, '', path);
    return () => cancelThumbScope(scope);
  }, [listing?.path]);
  const zoomRef = useCtrlWheelZoom(viewScale, onViewScaleChange, viewMode !== 'details');
  const iconEdge = Math.round(32 * viewScale);
  const thumbEdge = Math.round(48 * viewScale);
  const iconTileMin = Math.round(88 * viewScale);
  const thumbTileMin = Math.round(132 * viewScale);
  const labelSize = Math.round(12 * Math.min(viewScale, 1.6));

  const entries = useMemo(() => {
    const filtered = listing?.entries.filter(entry => showHidden || !isHidden(entry.name)) ?? [];
    return sortFileEntries(filtered, sort);
  }, [listing, sort, showHidden]);

  const toggle = (key: EntrySortKey) => setSort(current => current.key === key ? { key, direction: current.direction === 1 ? -1 : 1 } : { key, direction: 1 });

  const select = (entry: FileEntry, event: React.MouseEvent) => {
    if (event.shiftKey && entries) {
      const anchorIndex = entries.findIndex(item => item.name === anchor);
      const entryIndex = entries.findIndex(item => item.name === entry.name);
      if (anchorIndex >= 0 && entryIndex >= 0) {
        const start = Math.min(anchorIndex, entryIndex);
        const end = Math.max(anchorIndex, entryIndex);
        onSelect(entries.slice(start, end + 1));
        return;
      }
    }
    setAnchor(entry.name);
    onSelect([entry]);
  };

  const canGoUp = !!listing && listing.path !== '' && listing.path !== '/' && !/^[A-Za-z]:[\\/]*$/.test(listing.path) && listing.path !== '~';

  return (
    <div ref={zoomRef} className="flex-1 flex flex-col bg-app-surface rounded-lg border border-app-border shadow-lg overflow-hidden">
      <div className="bg-app-card px-3 py-2 border-b border-app-border flex items-center justify-between flex-shrink-0">
        <div className="flex items-center space-x-2 min-w-0 flex-1">
          <span className="text-xs font-semibold text-theme-fg-1 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-theme-fg-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
            Local
          </span>
          {favouritesControl}
          <div className="h-3 w-[1px] bg-app-border"></div>
          <DirectoryPathBar
            path={listing?.path ?? homePath}
            onNavigate={onNavigatePath}
            pathInputLabel="Local folder path"
          >
            {listing && localBreadcrumbTargets(listing.path).map((crumb, index, crumbs) => (
              <React.Fragment key={crumb.path}>
                {index > 0 && crumbs[index - 1]?.label !== '/' && <span className="text-theme-fg-4">/</span>}
                {index === 0 && isWindowsDriveLabel(crumb.label) ? (
                  <span className="inline-flex items-center gap-0.5 max-w-[8rem]">
                    {index < crumbs.length - 1 ? (
                      <button type="button" className="hover:text-theme-accent hover:underline truncate" title={crumb.path} onClick={() => onNavigatePath(crumb.path)}>{crumb.label}</button>
                    ) : (
                      <span className="text-theme-fg-1 truncate" title={crumb.path}>{crumb.label}</span>
                    )}
                    <LocalDriveMenu currentRoot={crumb.path} onSelect={onNavigatePath} />
                  </span>
                ) : index < crumbs.length - 1 ? (
                  <button type="button" className="hover:text-theme-accent hover:underline truncate max-w-[7rem]" title={crumb.path} onClick={() => onNavigatePath(crumb.path)}>{crumb.label}</button>
                ) : (
                  <span className="text-theme-fg-1 truncate max-w-[7rem]" title={crumb.path}>{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </DirectoryPathBar>
        </div>
        <div className="flex items-center space-x-2 flex-shrink-0">
          <button className="btn-pane-tool" title="Refresh local listing" onClick={onRefresh}>
            <RefreshIcon />
          </button>
          <button className="btn-pane-tool" title="New folder in this directory" aria-label="New local folder" onClick={onNewFolder} disabled={!listing || newFolderDisabled}>
            <FolderPlusIcon />
          </button>
          <button className="btn-pane-tool px-1.5 py-0.5 text-[10px] disabled:opacity-40" title={homePath ? `Open ${homePath}` : 'Open home folder'} onClick={onHome} disabled={!homePath || listing?.path === homePath}>
            Home
          </button>
          <button className="btn-pane-tool" title="Go up to parent folder" onClick={onUp} disabled={!canGoUp}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M5 10l7-7m0 0l7 7m-7-7v18" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
          </button>
        </div>
      </div>
      {viewMode === 'details' && (
        <>
          <div className="grid grid-cols-12 bg-app-base/70 text-[11px] font-medium text-theme-fg-3 px-3 py-1.5 border-b border-app-border select-none">
            <div className="col-span-6 flex items-center space-x-1 cursor-pointer hover:text-theme-fg-1" onClick={() => toggle('name')}>
              <span>Name</span>
              <SortGlyph active={sort.key === 'name'} direction={sort.direction} />
            </div>
            <div className="col-span-2 text-right flex items-center justify-end cursor-pointer hover:text-theme-fg-1" onClick={() => toggle('size')}>
              <span>Size</span>
              <SortGlyph active={sort.key === 'size'} direction={sort.direction} />
            </div>
            <div className="col-span-4 text-right pr-2 flex items-center justify-end cursor-pointer hover:text-theme-fg-1" onClick={() => toggle('modified')}>
              <span>Date Modified</span>
              <SortGlyph active={sort.key === 'modified'} direction={sort.direction} />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-app-borderSubtle/30 font-mono text-xs">
            {canGoUp && (
              <FileRowLocal entry={{ name: '..', kind: 'directory', modified: '' } as FileEntry} selected={selected} onSelect={select} onNavigate={onNavigate} showHidden={showHidden} viewMode={viewMode} viewScale={viewScale} />
            )}
            {entries?.map(e => <FileRowLocal key={e.name} entry={e} selected={selected} onSelect={select} onNavigate={onNavigate} showHidden={showHidden} viewMode={viewMode} viewScale={viewScale} />)}
          </div>
        </>
      )}
      {viewMode === 'icons' && (
        <div className="flex-1 overflow-y-auto p-3 grid content-start gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${iconTileMin}px, 1fr))` }}>
          {canGoUp && (
            <div className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onDoubleClick={() => onNavigate({ name: '..', kind: 'directory', modified: '' } as FileEntry)}>
              <svg className="text-theme-accent/80 group-hover:text-theme-accent mb-1" style={{ width: iconEdge, height: iconEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              <span className="text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full" style={{ fontSize: labelSize }}>..</span>
            </div>
          )}
          {entries?.map(e => (
            <div key={e.name} className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onClick={(ev) => select(e, ev as any)} onDoubleClick={() => onNavigate(e)}>
              {e.kind === 'directory' ? (
                <svg className="text-theme-yellow mb-1" style={{ width: iconEdge, height: iconEdge }} fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"></path></svg>
              ) : e.kind === 'symlink' ? (
                <SymlinkIcon className="mb-1" style={{ width: iconEdge, height: iconEdge }} />
              ) : (
                <svg className="text-theme-fg-3 mb-1" style={{ width: iconEdge, height: iconEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              )}
              <span className={`text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full ${selected.some(item => item.name === e.name) ? 'text-theme-accent font-medium' : ''}`} style={{ fontSize: labelSize }}>{e.name}</span>
            </div>
          ))}
        </div>
      )}
      {viewMode === 'thumbnails' && (
        <div className="flex-1 overflow-y-auto p-3 grid content-start gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbTileMin}px, 1fr))` }}>
          {canGoUp && (
            <div className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onDoubleClick={() => onNavigate({ name: '..', kind: 'directory', modified: '' } as FileEntry)}>
              <svg className="text-theme-accent/80 group-hover:text-theme-accent mb-1" style={{ width: thumbEdge, height: thumbEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              <span className="text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full" style={{ fontSize: labelSize }}>..</span>
            </div>
          )}
          {entries?.map(e => (
            <div key={e.name} className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onClick={(ev) => select(e, ev as any)} onDoubleClick={() => onNavigate(e)}>
              {isThumbnailCandidate(e.name, e.size, e.kind) ? (
                <EntryThumbnail entry={e} path={listing?.path || ''} isLocal={true} cacheDir=".thumb-cache-local" scope={thumbScopeKey(true, '', listing?.path || '')} edge={thumbEdge} fallbackIcon="file" />
              ) : e.kind === 'directory' ? (
                <svg className="text-theme-yellow mb-1" style={{ width: thumbEdge, height: thumbEdge }} fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"></path></svg>
              ) : e.kind === 'symlink' ? (
                <SymlinkIcon className="mb-1" style={{ width: thumbEdge, height: thumbEdge }} />
              ) : (
                <svg className="text-theme-fg-3 mb-1" style={{ width: thumbEdge, height: thumbEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              )}
              <span className={`text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full ${selected.some(item => item.name === e.name) ? 'text-theme-accent font-medium' : ''}`} style={{ fontSize: labelSize }}>{e.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PanelRemote({ listing, selected, showHidden, onSelect, onNavigate, onNavigatePath, onUp, onRefresh, onNewFolder, newFolderDisabled, viewMode, viewScale, onViewScaleChange, target, favouritesControl }: {
  listing: Listing | null;
  selected: FileEntry[];
  showHidden: boolean;
  onSelect: (entries: FileEntry[]) => void;
  onNavigate: (e: FileEntry) => void;
  onNavigatePath: (path: string) => void;
  onUp: () => void;
  onRefresh: () => void;
  onNewFolder: () => void;
  newFolderDisabled?: boolean;
  viewMode: ListingViewMode;
  viewScale: number;
  onViewScaleChange: (scale: number) => void;
  target: string;
  favouritesControl: React.ReactNode;
}) {
  const [sort, setSort] = useState<EntrySort>({ key: 'name', direction: 1 });
  const [anchor, setAnchor] = useState('');
  // Leaving a directory abandons its thumbnails so they stop downloading in the background.
  useEffect(() => {
    const path = listing?.path ?? '';
    if (!path) return;
    const scope = thumbScopeKey(false, target, path);
    return () => cancelThumbScope(scope);
  }, [listing?.path, target]);
  const zoomRef = useCtrlWheelZoom(viewScale, onViewScaleChange, viewMode !== 'details');
  const iconEdge = Math.round(32 * viewScale);
  const thumbEdge = Math.round(48 * viewScale);
  const iconTileMin = Math.round(88 * viewScale);
  const thumbTileMin = Math.round(132 * viewScale);
  const labelSize = Math.round(12 * Math.min(viewScale, 1.6));

  const entries = useMemo(() => {
    const filtered = listing?.entries.filter(entry => showHidden || !isHidden(entry.name)) ?? [];
    return sortFileEntries(filtered, sort);
  }, [listing, sort, showHidden]);

  const toggle = (key: EntrySortKey) => setSort(current => current.key === key ? { key, direction: current.direction === 1 ? -1 : 1 } : { key, direction: 1 });

  const select = (entry: FileEntry, event: React.MouseEvent) => {
    if (event.shiftKey && entries) {
      const anchorIndex = entries.findIndex(item => item.name === anchor);
      const entryIndex = entries.findIndex(item => item.name === entry.name);
      if (anchorIndex >= 0 && entryIndex >= 0) {
        const start = Math.min(anchorIndex, entryIndex);
        const end = Math.max(anchorIndex, entryIndex);
        onSelect(entries.slice(start, end + 1));
        return;
      }
    }
    setAnchor(entry.name);
    onSelect([entry]);
  };

  const canGoUp = !!listing && listing.path !== '' && listing.path !== '/' && listing.path !== '~';

  return (
    <div ref={zoomRef} className="flex-1 flex flex-col bg-app-surface rounded-lg border border-app-border shadow-lg overflow-hidden">
      <div className="bg-app-card px-3 py-2 border-b border-app-border flex items-center justify-between flex-shrink-0">
        <div className="flex items-center space-x-2 min-w-0 flex-1">
          <span className="text-xs font-semibold text-theme-fg-1 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-theme-green" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
            Remote
          </span>
          {favouritesControl}
          <div className="h-3 w-[1px] bg-app-border"></div>
          <DirectoryPathBar
            path={listing?.path ?? '/'}
            onNavigate={onNavigatePath}
            pathInputLabel="Remote folder path"
          >
            {listing && remoteBreadcrumbTargets(listing.path).map((crumb, index, crumbs) => (
              <React.Fragment key={crumb.path}>
                {index > 0 && <span className="text-theme-fg-4">/</span>}
                {index < crumbs.length - 1 ? (
                  <button type="button" className="hover:text-theme-green hover:underline truncate max-w-[7rem]" title={crumb.path} onClick={() => onNavigatePath(crumb.path)}>{crumb.label}</button>
                ) : (
                  <span className="text-theme-fg-1 truncate max-w-[7rem]" title={crumb.path}>{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </DirectoryPathBar>
        </div>
        <div className="flex items-center space-x-2 flex-shrink-0">
          <button className="btn-pane-tool" title="Refresh remote listing" onClick={onRefresh}>
            <RefreshIcon />
          </button>
          <button className="btn-pane-tool" title="New folder in this directory" aria-label="New remote folder" onClick={onNewFolder} disabled={!listing || newFolderDisabled}>
            <FolderPlusIcon />
          </button>
          <button className="btn-pane-tool" title="Go up to parent folder" onClick={onUp} disabled={!canGoUp}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M5 10l7-7m0 0l7 7m-7-7v18" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
          </button>
        </div>
      </div>
      {viewMode === 'details' && (
        <>
          <div className="grid grid-cols-12 bg-app-base/70 text-[11px] font-medium text-theme-fg-3 px-3 py-1.5 border-b border-app-border select-none">
            <div className="col-span-5 flex items-center space-x-1 cursor-pointer hover:text-theme-fg-1" onClick={() => toggle('name')}>
              <span>Name</span>
              <SortGlyph active={sort.key === 'name'} direction={sort.direction} />
            </div>
            <div className="col-span-2 text-right flex items-center justify-end cursor-pointer hover:text-theme-fg-1" onClick={() => toggle('size')}>
              <span>Size</span>
              <SortGlyph active={sort.key === 'size'} direction={sort.direction} />
            </div>
            <div className="col-span-2 text-center">Perms</div>
            <div className="col-span-3 text-right pr-2 flex items-center justify-end cursor-pointer hover:text-theme-fg-1" onClick={() => toggle('modified')}>
              <span>Date Modified</span>
              <SortGlyph active={sort.key === 'modified'} direction={sort.direction} />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-app-borderSubtle/30 font-mono text-xs">
            {canGoUp && (
              <FileRowRemote entry={{ name: '..', kind: 'directory', modified: '' } as FileEntry} selected={selected} onSelect={select} onNavigate={onNavigate} showHidden={showHidden} viewMode={viewMode} viewScale={viewScale} />
            )}
            {entries?.map(e => <FileRowRemote key={e.name} entry={e} selected={selected} onSelect={select} onNavigate={onNavigate} showHidden={showHidden} viewMode={viewMode} viewScale={viewScale} />)}
          </div>
        </>
      )}
      {viewMode === 'icons' && (
        <div className="flex-1 overflow-y-auto p-3 grid content-start gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${iconTileMin}px, 1fr))` }}>
          {canGoUp && (
            <div className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onDoubleClick={() => onNavigate({ name: '..', kind: 'directory', modified: '' } as FileEntry)}>
              <svg className="text-theme-accent/80 group-hover:text-theme-accent mb-1" style={{ width: iconEdge, height: iconEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              <span className="text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full" style={{ fontSize: labelSize }}>..</span>
            </div>
          )}
          {entries?.map(e => (
            <div key={e.name} className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onClick={(ev) => select(e, ev as any)} onDoubleClick={() => onNavigate(e)}>
              {e.kind === 'directory' ? (
                <svg className="text-theme-yellow mb-1" style={{ width: iconEdge, height: iconEdge }} fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"></path></svg>
              ) : e.kind === 'symlink' ? (
                <SymlinkIcon className="mb-1" style={{ width: iconEdge, height: iconEdge }} />
              ) : (
                <svg className="text-theme-fg-3 mb-1" style={{ width: iconEdge, height: iconEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              )}
              <span className={`text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full ${selected.some(item => item.name === e.name) ? 'text-theme-accent font-medium' : ''}`} style={{ fontSize: labelSize }}>{e.name}</span>
            </div>
          ))}
        </div>
      )}
      {viewMode === 'thumbnails' && (
        <div className="flex-1 overflow-y-auto p-3 grid content-start gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbTileMin}px, 1fr))` }}>
          {canGoUp && (
            <div className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onDoubleClick={() => onNavigate({ name: '..', kind: 'directory', modified: '' } as FileEntry)}>
              <svg className="text-theme-accent/80 group-hover:text-theme-accent mb-1" style={{ width: thumbEdge, height: thumbEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              <span className="text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full" style={{ fontSize: labelSize }}>..</span>
            </div>
          )}
          {entries?.map(e => (
            <div key={e.name} className="flex flex-col items-center p-2 rounded hover:bg-app-rowHover cursor-pointer group" onClick={(ev) => select(e, ev as any)} onDoubleClick={() => onNavigate(e)}>
              {isThumbnailCandidate(e.name, e.size, e.kind) ? (
                <EntryThumbnail entry={e} path={listing?.path || ''} isLocal={false} target={target} cacheDir=".thumb-cache-remote" scope={thumbScopeKey(false, target, listing?.path || '')} edge={thumbEdge} fallbackIcon="file" />
              ) : e.kind === 'directory' ? (
                <svg className="text-theme-yellow mb-1" style={{ width: thumbEdge, height: thumbEdge }} fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"></path></svg>
              ) : e.kind === 'symlink' ? (
                <SymlinkIcon className="mb-1" style={{ width: thumbEdge, height: thumbEdge }} />
              ) : (
                <svg className="text-theme-fg-3 mb-1" style={{ width: thumbEdge, height: thumbEdge }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>
              )}
              <span className={`text-theme-fg-1 group-hover:text-theme-accent text-center truncate w-full ${selected.some(item => item.name === e.name) ? 'text-theme-accent font-medium' : ''}`} style={{ fontSize: labelSize }}>{e.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Renderer error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-app-base text-theme-fg-1 p-6">
          <div className="w-full max-w-lg bg-app-surface border border-app-border rounded-xl p-5 shadow-2xl">
            <h1 className="text-sm font-semibold text-theme-red mb-2">Something went wrong</h1>
            <pre className="text-xs font-mono whitespace-pre-wrap text-theme-fg-3 bg-app-card p-3 rounded border border-app-border max-h-64 overflow-auto">{this.state.error.message}</pre>
            <div className="flex justify-end gap-2 mt-4">
              <button className="px-3 py-1.5 rounded bg-app-card hover:bg-app-cardActive border border-app-border text-xs" onClick={() => this.setState({ error: null })}>Try again</button>
              <button className="px-3 py-1.5 rounded bg-theme-accent hover:brightness-110 text-white text-xs font-medium" onClick={() => window.location.reload()}>Reload</button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [selectedProfile, setSelectedProfile] = useState('');
  const [manual, setManual] = useState('');
  const [target, setTarget] = useState('');
  const [local, setLocal] = useState<Listing | null>(null);
  const [remote, setRemote] = useState<Listing | null>(null);
  const [localSelected, setLocalSelected] = useState<FileEntry[]>([]);
  const [remoteSelected, setRemoteSelected] = useState<FileEntry[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<{ kind: string; message: string } | null>(null);
  const [answer, setAnswer] = useState('');
  const [progress, setProgress] = useState<{ operation: string; percent: number; detail: string } | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [localViewMode, setLocalViewMode] = useState<ListingViewMode>('details');
  const [remoteViewMode, setRemoteViewMode] = useState<ListingViewMode>('details');
  const [localViewScale, setLocalViewScale] = useState<number>(1);
  const [remoteViewScale, setRemoteViewScale] = useState<number>(1);
  const [dialog, setDialog] = useState<{ side: 'local' | 'remote'; kind: 'rename' | 'remove'; name: string; value: string; kind2: string } | null>(null);
  const [favourites, setFavourites] = useState<StoredFavouriteFile>(EMPTY_FAVOURITES);
  const [localHome, setLocalHome] = useState('');
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState<string | null>(null);
  const [updateAsked, setUpdateAsked] = useState(false);
  const [updateSettings, setUpdateSettings] = useState<UpdateSettings>(() => loadStoredUpdateSettings());
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = loadStoredTheme();
    applyThemeToDocument(stored);
    return stored;
  });
  const startupCheckDone = useRef(false);

  useEffect(() => {
    applyThemeToDocument(theme);
    storeTheme(theme);
  }, [theme]);

  useEffect(() => {
    void window.sftp.listProfiles().then(items => {
      setProfiles(items);
      if (items[0]) setSelectedProfile(items[0].alias);
    });
    void window.sftp.localHome().then(setLocalHome).catch(() => undefined);
    void window.sftp.listLocal().then(setLocal).catch(e => setError(String((e as Error).message ?? e)));
    void window.sftp.loadFavourites().then(setFavourites).catch(e => setError(String((e as Error).message ?? e)));
  }, []);

  useEffect(() => window.sftp.onPrompt(p => { setAuthPrompt(p); setAnswer(''); }), []);
  useEffect(() => window.sftp.onProgress(setProgress), []);
  useEffect(() => {
    void window.sftp.updateState().then(setUpdate).catch(() => undefined);
    return window.sftp.onUpdateState(setUpdate);
  }, []);
  useEffect(() => {
    if (startupCheckDone.current || !updateSettings.checkOnStartup) return;
    const timer = window.setTimeout(() => {
      startupCheckDone.current = true;
      void window.sftp.checkForUpdates().catch(() => undefined);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [updateSettings.checkOnStartup]);
  const thumbBatch = useSyncExternalStore(subscribeThumbBatch, getThumbBatch);

  const profile = useMemo(() => profiles.find(p => p.alias === selectedProfile), [profiles, selectedProfile]);
  const connectTarget = profile ? profileTarget(profile) : manual.trim();

  const fail = (e: unknown) => setError(String((e as Error).message ?? e));

  function updateUpdateSettings(patch: Partial<UpdateSettings>) {
    setUpdateSettings(previous => {
      const next = { ...previous, ...patch };
      storeUpdateSettings(next);
      return next;
    });
  }

  function checkForUpdatesNow() {
    setUpdateAsked(true);
    void window.sftp.checkForUpdates().catch(e => setError(String((e as Error).message ?? e)));
  }

  function closeUpdatePrompt() {
    if (update && update.status === 'available') setDismissedUpdate(update.version);
    setUpdateAsked(false);
  }

  async function connect() {
    setError('');
    setBusy(true);
    try {
      setTarget(connectTarget);
      setRemote(await window.sftp.listRemote(connectTarget));
      setStatus(`Connected to ${connectTarget}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function refreshRemote() {
    if (target && remote) setRemote(await window.sftp.listRemote(target, remote.path));
  }

  async function refreshLocal() {
    if (local) setLocal(await window.sftp.listLocal(local.path));
  }

  function localParent(path: string) {
    return localParentPath(path);
  }

  function remoteParent(path: string) {
    const normalized = path.replace(/\/$/, '');
    if (normalized === '~' || normalized === '/') return normalized;
    const parent = normalized.replace(/\/[^/]*$/, '');
    return parent || '/';
  }

  async function localNav(e: FileEntry) {
    if (!local) return;
    try {
      setLocal(await window.sftp.listLocal(localChildPath(local.path, e.name)));
      setLocalSelected([]);
    } catch (e) {
      fail(e);
    }
  }

  async function localUp() {
    if (!local) return;
    try {
      setLocal(await window.sftp.listLocal(localParent(local.path)));
      setLocalSelected([]);
    } catch (e) {
      fail(e);
    }
  }

  async function remoteNav(e: FileEntry) {
    if (!remote || !target) return;
    try {
      setRemote(await window.sftp.listRemote(target, remote.path.replace(/\/$/, '') + '/' + e.name));
      setRemoteSelected([]);
    } catch (e) {
      fail(e);
    }
  }

  async function remoteUp() {
    if (!remote || !target) return;
    try {
      setRemote(await window.sftp.listRemote(target, remoteParent(remote.path)));
      setRemoteSelected([]);
    } catch (e) {
      fail(e);
    }
  }

  async function localGo(path: string) {
    try {
      setLocal(await window.sftp.listLocal(path));
      setLocalSelected([]);
    } catch (e) {
      fail(e);
    }
  }

  async function remoteGo(path: string) {
    if (!target) return;
    try {
      setRemote(await window.sftp.listRemote(target, path));
      setRemoteSelected([]);
    } catch (e) {
      fail(e);
    }
  }

  function updateFavourites(next: StoredFavouriteFile) {
    setFavourites(next);
    void window.sftp.saveFavourites(next).catch(e => setError(String((e as Error).message ?? e)));
  }

  function toggleFavouriteAt(place: FavouritePlace, path: string) {
    const existing = findFavourite(favourites, place, path);
    const next = toggleFavourite(favourites, place, path, { id: crypto.randomUUID(), now: new Date() });
    if (next === favourites) return;
    updateFavourites(next);
    setStatus(existing ? `Removed ${path} from favourites` : `Added ${path} to favourites`);
  }

  function removeFavouriteAt(favourite: FavouriteDirectory) {
    updateFavourites(removeFavourite(favourites, favourite.id));
    setStatus(`Removed ${favourite.path} from favourites`);
  }

  async function jumpToFavourite(favourite: FavouriteDirectory) {
    if (favourite.place === 'local') {
      await localGo(favourite.path);
    } else if (favourite.target === target) {
      await remoteGo(favourite.path);
    } else {
      setStatus(`Connect to ${favourite.target} before opening ${favourite.path}`);
    }
  }

  function startMkdir(side: 'local' | 'remote') {
    if (side === 'local' && !local) return;
    if (side === 'remote' && (!target || !remote)) return;
    setDialog({ side, kind: 'rename', name: '', value: '', kind2: 'mkdir' });
  }

  function remoteAction(action: 'rename' | 'remove') {
    if (!target || !remote) return;
    const selected = remoteSelected[0];
    if (action === 'rename' && selected) {
      setDialog({ side: 'remote', kind: 'rename', name: selected.name, value: selected.name, kind2: 'rename' });
      return;
    }
    if (action === 'remove' && selected) {
      setDialog({ side: 'remote', kind: 'remove', name: selected.name, value: '', kind2: selected.kind });
      return;
    }
  }

  async function submitDialog() {
    if (!dialog) return;
    const current = dialog;
    if (current.kind === 'remove') {
      if (!target || !remote) return;
      setDialog(null);
      try {
        await window.sftp.remove(target, remote.path + '/' + current.name, current.kind2);
        setStatus(`Deleted ${current.name}`);
        await refreshRemote();
        setRemoteSelected([]);
      } catch (e) {
        fail(e);
      }
    } else {
      const name = current.value.trim();
      if (!name) return;
      if (current.kind2 === 'rename' && name === current.name) {
        setDialog(null);
        return;
      }
      setDialog(null);
      try {
        if (current.kind2 === 'mkdir') {
          if (current.side === 'local') {
            if (!local) return;
            await window.sftp.mkdirLocal(localChildPath(local.path, name));
            setStatus(`Created local folder ${name}`);
            await refreshLocal();
          } else {
            if (!target || !remote) return;
            await window.sftp.mkdir(target, remote.path + '/' + name);
            setStatus(`Created remote folder ${name}`);
            await refreshRemote();
            setRemoteSelected([]);
          }
        } else {
          if (!target || !remote) return;
          await window.sftp.rename(target, remote.path + '/' + current.name, remote.path + '/' + name);
          setStatus(`Renamed ${current.name}`);
          await refreshRemote();
          setRemoteSelected([]);
        }
      } catch (e) {
        fail(e);
      }
    }
  }

  async function transfer(direction: 'upload' | 'download') {
    if (!target || !local || !remote) return;
    const items = direction === 'upload' ? localSelected : remoteSelected;
    if (!items.length) return;
    setBusy(true);
    setError('');
    try {
      for (const [index, item] of items.entries()) {
        setStatus(`${direction === 'upload' ? 'Uploading' : 'Downloading'} ${index + 1}/${items.length}: ${item.name}`);
        if (direction === 'upload') await window.sftp.upload(target, localChildPath(local.path, item.name), remote.path, item.kind);
        else await window.sftp.download(target, remote.path + '/' + item.name, local.path, item.kind);
      }
      setStatus(`${direction === 'upload' ? 'Uploaded' : 'Downloaded'} ${items.length} item${items.length === 1 ? '' : 's'}`);
      await refreshLocal();
      await refreshRemote();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const updatePromptOpen = shouldPrompt(update, updateSettings.skippedVersion, dismissedUpdate, updateAsked);

  return (
    <div className="bg-app-base text-theme-fg-1 font-sans antialiased h-screen flex flex-col overflow-hidden">
      {/* Window Title Bar */}
      <header className="h-9 bg-app-surface border-b border-app-border/80 flex items-center justify-between px-3 select-none flex-shrink-0 z-40" data-purpose="desktop-titlebar">
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-2">
            <svg className="w-4 h-4 text-theme-accent fill-current" viewBox="0 0 24 24">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
            </svg>
            <span className="text-xs font-semibold tracking-wider text-theme-fg-1">ZeroG <span className="text-theme-accent font-normal">SFTP</span></span>
          </div>
          <div className="h-3 w-[1px] bg-app-border/60"></div>
          <div className="flex items-center space-x-1.5 px-2 py-0.5 rounded-full bg-theme-green/10 border border-theme-green/30 text-[11px] text-theme-green font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-theme-green animate-pulse"></span>
            <span>{target ? `Connected: ${target}` : 'Not Connected'}</span>
            <span className="text-theme-green/70 font-sans">|</span>
            <span className="text-theme-fg-3">{busy ? 'Connecting...' : 'Ready'}</span>
          </div>
        </div>
        <div className="flex items-center -mr-3 text-theme-fg-3 h-full">
          <ThemeControl theme={theme} onThemeChange={setTheme} />
          <UpdateControl
            state={update}
            checkOnStartup={updateSettings.checkOnStartup}
            skippedVersion={updateSettings.skippedVersion}
            onStartupChange={checkOnStartup => updateUpdateSettings({ checkOnStartup })}
            onCheck={checkForUpdatesNow}
            onClearSkipped={() => updateUpdateSettings({ skippedVersion: '' })}
          />
          <button className="h-full px-3.5 hover:bg-app-cardActive/80 transition-colors flex items-center justify-center" title="Minimize">
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M20 12H4" strokeLinecap="round" strokeWidth="2"></path></svg>
          </button>
          <button className="h-full px-3.5 hover:bg-app-cardActive/80 transition-colors flex items-center justify-center" title="Maximize / Restore">
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M4 4h16v16H4z" strokeLinecap="round" strokeWidth="2"></path></svg>
          </button>
          <button className="h-full px-4 hover:bg-theme-red hover:text-white transition-colors flex items-center justify-center" title="Close" onClick={() => window.close()}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M6 18L18 6M6 6l12 12" strokeLinecap="round" strokeWidth="2"></path></svg>
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-app-base">
        {/* Quick Connect Toolbar */}
        <section className="px-4 py-2.5 bg-app-surface/90 border-b border-app-border flex flex-wrap items-center justify-between gap-3 flex-shrink-0" data-purpose="connection-bar">
          <div className="flex items-center space-x-2 flex-1 max-w-4xl">
            <div className="relative w-80">
              <div className="flex items-center bg-app-card border border-app-border rounded-md px-3 py-1.5 focus-within:border-theme-accent focus-within:ring-1 focus-within:ring-theme-accent transition-all shadow-inner">
                <svg className="w-4 h-4 text-theme-accent mr-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path d="M5 12h14M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
                </svg>
                <select className="w-full bg-transparent border-0 p-0 text-xs font-mono text-theme-fg-1 focus:ring-0 cursor-pointer" value={selectedProfile} onChange={e => setSelectedProfile(e.target.value)}>
                  <option className="bg-app-card text-theme-fg-1" value="">Manual connection</option>
                  {profiles.map(p => <option className="bg-app-card text-theme-fg-1" key={p.alias} value={p.alias}>{p.alias}{p.hostName ? ` — ${p.user ? `${p.user}@` : ''}${p.hostName}` : ''}</option>)}
                </select>
              </div>
            </div>
            <div className="relative flex-1">
              <input className="w-full bg-app-card border border-app-border rounded-md px-3 py-1.5 text-xs font-mono text-theme-fg-1 placeholder-theme-fg-4 focus:border-theme-accent focus:ring-1 focus:ring-theme-accent shadow-inner" placeholder="user@host:port or ~/.ssh/config alias" type="text" value={manual} onChange={e => setManual(e.target.value)} disabled={!!profile} />
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <button className="px-4 py-1.5 bg-theme-accent hover:brightness-110 text-white rounded-md text-xs font-medium tracking-wide flex items-center space-x-1.5 transition-all shadow-md hover:shadow-theme-accent/20 active:translate-y-px" onClick={() => void connect()} disabled={busy || !connectTarget}>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M13 10V3L4 14h7v7l9-11h-7z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              <span>{busy ? 'Connecting...' : 'Reconnect'}</span>
            </button>
            <button className="px-3 py-1.5 bg-theme-red/10 hover:bg-theme-red/20 text-theme-red border border-theme-red/30 rounded-md text-xs font-medium transition-colors flex items-center space-x-1" onClick={() => { setTarget(''); setRemote(null); setStatus('Disconnected'); }}>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              <span>Disconnect</span>
            </button>
          </div>
        </section>

        {/* Command Toolbar */}
        <section className="px-4 py-2 bg-app-base border-b border-app-border flex items-center justify-between text-xs flex-shrink-0" data-purpose="app-action-bar">
          <div className="flex items-center space-x-1.5">
            <button className="flex items-center space-x-1 px-3 py-1 bg-theme-accent/20 hover:bg-theme-accent/30 text-theme-accent border border-theme-accent/40 rounded transition-all" onClick={() => void transfer('upload')} disabled={!localSelected.length || !remote || busy || !!progress}>
              <svg className="w-3.5 h-3.5 text-theme-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              <span>Upload selected →</span>
            </button>
            <button className="flex items-center space-x-1 px-3 py-1 bg-theme-accent/20 hover:bg-theme-accent/30 text-theme-accent border border-theme-accent/40 rounded transition-all" onClick={() => void transfer('download')} disabled={!remoteSelected.length || !local || busy || !!progress}>
              <svg className="w-3.5 h-3.5 text-theme-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3 3m0 0l3-3m-3 3V10" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              <span>← Download selected</span>
            </button>
            <div className="h-4 w-[1px] bg-app-cardActive mx-1"></div>
            <button className="flex items-center space-x-1 px-2.5 py-1 bg-app-card hover:bg-app-cardActive text-theme-fg-2 border border-app-border rounded transition-colors" onClick={() => void remoteAction('rename')} disabled={remoteSelected.length !== 1 || busy || !!progress}>
              <svg className="w-3.5 h-3.5 text-theme-fg-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              <span>Rename</span>
            </button>
            <button className="flex items-center space-x-1 px-2.5 py-1 bg-app-card hover:bg-theme-red/10 text-theme-fg-2 hover:text-theme-red border border-app-border rounded transition-colors" onClick={() => void remoteAction('remove')} disabled={remoteSelected.length !== 1 || busy || !!progress}>
              <svg className="w-3.5 h-3.5 text-theme-red" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              <span>Delete</span>
            </button>
            <div className="h-4 w-[1px] bg-app-cardActive mx-1"></div>
            <div className="flex items-center space-x-1 bg-app-card border border-app-border rounded px-2 py-1">
              <span className="text-theme-fg-3 text-[10px]">Local:</span>
              <ViewModeToggle mode={localViewMode} onChange={setLocalViewMode} />
              {localViewMode !== 'details' && (
                <>
                  <div className="h-3 w-[1px] bg-app-border mx-0.5"></div>
                  <button className="px-1.5 py-0.5 text-[10px] rounded text-theme-fg-2 hover:bg-app-cardActive disabled:opacity-40" title="Zoom out (Ctrl + mouse wheel)" onClick={() => setLocalViewScale(scale => clampViewScale(scale / 1.1))} disabled={localViewScale <= MIN_VIEW_SCALE}>−</button>
                  <span className="text-theme-fg-3 text-[10px] w-8 text-center tabular-nums" title="Ctrl + mouse wheel to zoom">{Math.round(localViewScale * 100)}%</span>
                  <button className="px-1.5 py-0.5 text-[10px] rounded text-theme-fg-2 hover:bg-app-cardActive disabled:opacity-40" title="Zoom in (Ctrl + mouse wheel)" onClick={() => setLocalViewScale(scale => clampViewScale(scale * 1.1))} disabled={localViewScale >= MAX_VIEW_SCALE}>+</button>
                </>
              )}
            </div>
            <div className="flex items-center space-x-1 bg-app-card border border-app-border rounded px-2 py-1 ml-2">
              <span className="text-theme-fg-3 text-[10px]">Remote:</span>
              <ViewModeToggle mode={remoteViewMode} onChange={setRemoteViewMode} />
              {remoteViewMode !== 'details' && (
                <>
                  <div className="h-3 w-[1px] bg-app-border mx-0.5"></div>
                  <button className="px-1.5 py-0.5 text-[10px] rounded text-theme-fg-2 hover:bg-app-cardActive disabled:opacity-40" title="Zoom out (Ctrl + mouse wheel)" onClick={() => setRemoteViewScale(scale => clampViewScale(scale / 1.1))} disabled={remoteViewScale <= MIN_VIEW_SCALE}>−</button>
                  <span className="text-theme-fg-3 text-[10px] w-8 text-center tabular-nums" title="Ctrl + mouse wheel to zoom">{Math.round(remoteViewScale * 100)}%</span>
                  <button className="px-1.5 py-0.5 text-[10px] rounded text-theme-fg-2 hover:bg-app-cardActive disabled:opacity-40" title="Zoom in (Ctrl + mouse wheel)" onClick={() => setRemoteViewScale(scale => clampViewScale(scale * 1.1))} disabled={remoteViewScale >= MAX_VIEW_SCALE}>+</button>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center space-x-4">
            <label className="flex items-center space-x-2 cursor-pointer text-theme-fg-3 hover:text-theme-fg-1">
              <input checked={showHidden} className="field-checkbox w-3.5 h-3.5" type="checkbox" onChange={e => setShowHidden(e.target.checked)} />
              <span className="text-xs">Show hidden files</span>
            </label>
            <button className="p-1 rounded hover:bg-app-cardActive text-theme-fg-3 hover:text-theme-fg-1 transition-colors" title="Refresh local and remote listings" onClick={async () => { await refreshLocal(); await refreshRemote(); }}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
            </button>
          </div>
        </section>

        {/* Thumbnail batch banner: one steady bar until every image is processed. */}
        {thumbBatch.active && (
          <div className="bg-theme-accent/10 border-b border-theme-accent/30 px-4 py-2 flex items-center gap-4 text-xs" data-purpose="thumbnail-batch-progress">
            <div className="flex items-center space-x-3 min-w-0 flex-1">
              <div className="p-1 rounded bg-theme-accent/20 text-theme-accent animate-spin">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex justify-between items-center text-[11px] mb-1">
                  <span className="text-theme-fg-1 font-mono truncate">Generating thumbnails…</span>
                  <span className="text-theme-fg-3 font-mono">{thumbBatch.done} / {thumbBatch.total}</span>
                </div>
                <div className="w-full bg-app-cardActive rounded-full h-1.5 overflow-hidden">
                  <div className="bg-gradient-to-r from-theme-accent to-theme-cyan h-1.5 rounded-full transition-all duration-300" style={{ width: `${thumbBatch.total ? Math.round((thumbBatch.done / thumbBatch.total) * 100) : 0}%` }}></div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Live Transfer Banner */}
        {progress && (
          <div className="bg-theme-accent/10 border-b border-theme-accent/30 px-4 py-2 flex items-center justify-between gap-4 text-xs" data-purpose="active-transfer-progress">
            <div className="flex items-center space-x-3 min-w-0 flex-1">
              <div className="p-1 rounded bg-theme-accent/20 text-theme-accent animate-spin">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex justify-between items-center text-[11px] mb-1">
                  <span className="text-theme-fg-1 font-mono truncate">{progress.operation}: {progress.detail}</span>
                  <span className="text-theme-fg-3 font-mono">{progress.percent}%</span>
                </div>
                <div className="w-full bg-app-cardActive rounded-full h-1.5 overflow-hidden">
                  <div className="bg-gradient-to-r from-theme-accent to-theme-cyan h-1.5 rounded-full transition-all duration-300" style={{ width: `${progress.percent}%` }}></div>
                </div>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              <button className="px-2 py-0.5 bg-app-cardActive hover:bg-app-cardActive text-theme-fg-2 border border-app-border rounded text-[11px]" onClick={() => void window.sftp.cancel()}>Cancel</button>
            </div>
          </div>
        )}

        {/* Dual Panel Explorer Area */}
        <main className="flex-1 flex min-h-0 overflow-hidden p-3 gap-2" data-purpose="two-panel-explorer">
          <PanelLocal
            listing={local}
            selected={localSelected}
            showHidden={showHidden}
            onSelect={setLocalSelected}
            onNavigate={e => void localNav(e)}
            onNavigatePath={path => void localGo(path)}
            onUp={() => void localUp()}
            onRefresh={() => void refreshLocal()}
            onNewFolder={() => startMkdir('local')}
            newFolderDisabled={busy || !!progress}
            onHome={() => { if (localHome) void localGo(localHome); }}
            homePath={localHome}
            viewMode={localViewMode}
            viewScale={localViewScale}
            onViewScaleChange={setLocalViewScale}
            favouritesControl={
              <FavouritesControl
                place={{ kind: 'local' }}
                currentPath={local?.path}
                favourites={favourites}
                remoteTarget={target}
                isFavourite={Boolean(local && findFavourite(favourites, { kind: 'local' }, local.path))}
                onToggle={toggleFavouriteAt}
                onJump={favourite => void jumpToFavourite(favourite)}
                onRemove={removeFavouriteAt}
              />
            }
          />

          <div className="flex flex-col justify-center items-center space-y-2 px-1 flex-shrink-0" data-purpose="center-transfer-arrows">
            <button className="p-2.5 rounded-lg bg-app-card hover:bg-theme-accent text-theme-fg-2 hover:text-white border border-app-border hover:border-theme-accent shadow-md transition-all active:scale-95 group" title="Upload selection to remote server" onClick={() => void transfer('upload')} disabled={!localSelected.length || !remote || busy || !!progress}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M14 5l7 7m0 0l-7 7m7-7H3" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5"></path></svg>
            </button>
            <button className="p-2.5 rounded-lg bg-app-card hover:bg-theme-accent text-theme-fg-2 hover:text-white border border-app-border hover:border-theme-accent shadow-md transition-all active:scale-95 group" title="Download selection to local disk" onClick={() => void transfer('download')} disabled={!remoteSelected.length || !local || busy || !!progress}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M10 19l-7-7m0 0l7-7m-7 7h18" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5"></path></svg>
            </button>
          </div>

          <PanelRemote
            listing={remote}
            selected={remoteSelected}
            showHidden={showHidden}
            onSelect={setRemoteSelected}
            onNavigate={e => void remoteNav(e)}
            onNavigatePath={path => void remoteGo(path)}
            onUp={() => void remoteUp()}
            onRefresh={() => void refreshRemote()}
            onNewFolder={() => startMkdir('remote')}
            newFolderDisabled={!remote || busy || !!progress}
            viewMode={remoteViewMode}
            viewScale={remoteViewScale}
            onViewScaleChange={setRemoteViewScale}
            target={target}
            favouritesControl={
              <FavouritesControl
                place={{ kind: 'remote', target }}
                currentPath={remote?.path}
                favourites={favourites}
                remoteTarget={target}
                isFavourite={Boolean(remote && target && findFavourite(favourites, { kind: 'remote', target }, remote.path))}
                onToggle={toggleFavouriteAt}
                onJump={favourite => void jumpToFavourite(favourite)}
                onRemove={removeFavouriteAt}
              />
            }
          />
        </main>

        {/* Log Drawer and Status Bar */}
        <section className="flex-shrink-0 bg-app-surface border-t border-app-border" data-purpose="bottom-dock-status">
          <footer className="h-6 px-3 flex items-center justify-between text-[11px] text-theme-fg-3 bg-app-surface select-none">
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-1.5">
                <span className={`w-2 h-2 rounded-full ${target ? 'bg-theme-green' : 'bg-theme-fg-3'}`}></span>
                <span className="text-theme-fg-2 font-medium">{target ? 'Connected' : 'Ready'}</span>
              </div>
              <span>SFTP Protocol v3</span>
              <span className="text-theme-fg-4">|</span>
              <span>Transfers: <strong className="text-theme-accent">{progress ? '1 active' : '0 active'}</strong>, <span className="text-theme-fg-3">{localSelected.length + remoteSelected.length} selected</span></span>
            </div>
            <div className="flex items-center space-x-3 font-mono text-[10px]">
              <span className="text-theme-fg-4">UTF-8</span>
              <span className="text-theme-fg-4">|</span>
              <span className="text-theme-fg-3">OpenSSH</span>
            </div>
          </footer>
        </section>
      </div>

      {/* Authentication Prompt */}
      {authPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <form className="bg-app-surface border border-app-border rounded-xl shadow-2xl w-full max-w-md p-5 glow-accent" onSubmit={async e => {
            e.preventDefault();
            try {
              await window.sftp.answerPrompt(authPrompt.kind === 'host-key' ? 'yes' : answer);
              setAuthPrompt(null);
            } catch (err) {
              fail(err);
            }
          }}>
            <div className="flex items-center space-x-3 mb-3">
              <div className="p-2 rounded-lg bg-theme-accent/20 text-theme-accent">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-theme-fg-1">{authPrompt.kind === 'host-key' ? 'Verify host key' : 'Authentication required'}</h3>
              </div>
            </div>
            <pre className="bg-app-card p-3 rounded-md text-xs font-mono text-theme-fg-2 mb-4 border border-app-border overflow-auto max-h-40">{authPrompt.message}</pre>
            {authPrompt.kind === 'host-key' ? (
              <p className="text-xs text-theme-fg-3 mb-4">Only accept this key if you recognize the host and fingerprint.</p>
            ) : (
              <input autoFocus className="w-full bg-app-card border border-app-border rounded-md px-3 py-1.5 text-xs font-mono text-theme-fg-1 placeholder-theme-fg-4 focus:border-theme-accent focus:ring-1 focus:ring-theme-accent shadow-inner mb-4" type="password" value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Password or passphrase" />
            )}
            <div className="flex justify-end space-x-2 text-xs">
              <button type="button" className="px-3.5 py-1.5 rounded-md bg-app-card hover:bg-app-cardActive text-theme-fg-2 border border-app-border" onClick={() => { void window.sftp.answerPrompt('no'); setAuthPrompt(null); }}>Cancel</button>
              <button type="submit" className="px-3.5 py-1.5 rounded-md bg-theme-accent hover:brightness-110 text-white font-medium shadow-md">{authPrompt.kind === 'host-key' ? 'Accept' : 'Continue'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Action Dialog */}
      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <form className="bg-app-surface border border-app-border rounded-xl shadow-2xl w-full max-w-md p-5 glow-accent" onSubmit={e => { e.preventDefault(); void submitDialog(); }}>
            <div className="flex items-center space-x-3 mb-3">
              <div className={`p-2 rounded-lg ${dialog.kind2 === 'mkdir' ? 'bg-theme-yellow/20 text-theme-yellow' : dialog.kind2 === 'rename' ? 'bg-theme-accent/20 text-theme-accent' : 'bg-theme-red/20 text-theme-red'}`}>
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  {dialog.kind2 === 'mkdir' && <><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5A1.5 1.5 0 0 1 17.5 19h-13A1.5 1.5 0 0 1 3 17.5z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /><path d="M11 11v5M8.5 13.5h5" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></>}
                  {dialog.kind2 === 'rename' && <path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>}
                  {dialog.kind === 'remove' && <path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>}
                </svg>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-theme-fg-1">{dialog.kind2 === 'mkdir' ? (dialog.side === 'local' ? 'New local folder' : 'New remote folder') : dialog.kind2 === 'rename' ? 'Rename' : 'Delete'}</h3>
              </div>
            </div>
            {dialog.kind === 'remove' ? (
              <p className="text-xs text-theme-fg-3 mb-4">Delete {dialog.name}? This cannot be undone.</p>
            ) : (
              <div className="bg-app-card p-3 rounded-md text-xs font-mono text-theme-fg-2 mb-4 border border-app-border">
                <p>{dialog.kind2 === 'mkdir' ? 'Folder name' : 'New name'} for {dialog.kind2 === 'mkdir' ? '' : dialog.name}</p>
                <input autoFocus className="w-full bg-app-base border border-app-border rounded-md px-3 py-1.5 text-xs font-mono text-theme-fg-1 placeholder-theme-fg-4 focus:border-theme-accent focus:ring-1 focus:ring-theme-accent shadow-inner mt-2" value={dialog.value} onChange={e => setDialog({ ...dialog, value: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') setDialog(null); }} placeholder={dialog.kind2 === 'mkdir' ? 'Folder name' : 'New name'} />
              </div>
            )}
            <div className="flex justify-end space-x-2 text-xs">
              <button type="button" className="px-3.5 py-1.5 rounded-md bg-app-card hover:bg-app-cardActive text-theme-fg-2 border border-app-border" onClick={() => setDialog(null)}>Cancel</button>
              <button type="submit" className="px-3.5 py-1.5 rounded-md bg-theme-accent hover:brightness-110 text-white font-medium shadow-md">{dialog.kind === 'remove' ? 'Delete' : dialog.kind2 === 'mkdir' ? 'Create' : 'Rename'}</button>
            </div>
          </form>
        </div>
      )}

      {updatePromptOpen && update && update.status === 'available' ? (
        <UpdatePrompt
          state={update}
          onOpenRelease={() => void window.sftp.openReleasePage().catch(e => setError(String((e as Error).message ?? e)))}
          onLater={closeUpdatePrompt}
          onSkip={() => {
            updateUpdateSettings({ skippedVersion: update.version });
            setUpdateAsked(false);
          }}
        />
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>);
