// Local filesystem path helpers for mixed-platform support.
// Paths are handled by shape so the same code serves Windows (drive letters,
// backslashes) and POSIX (absolute paths, forward slashes) without an explicit
// platform flag in the renderer.

export function isWindowsLocalPath(path: string): boolean {
  return /^[A-Za-z]:([\\/]|$)/.test(path) || path.startsWith('\\');
}

/** Join a directory and a child name using the separator the directory already uses. */
export function localChildPath(base: string, name: string): string {
  if (!base) return name;
  const trimmed = base.replace(/[\\/]+$/, '');
  if (!trimmed) return `/${name}`;
  return `${trimmed}${isWindowsLocalPath(trimmed) ? '\\' : '/'}${name}`;
}

/** Parent of a local directory, clamped at the drive root or "/". */
export function localParentPath(path: string): string {
  if (!path) return path;
  if (/^[A-Za-z]:[\\/]?$/.test(path)) return `${path.slice(0, 2)}\\`;
  const trimmed = path.replace(/[\\/]+$/, '');
  if (!trimmed) return '/';
  if (trimmed === '~') return trimmed;
  const parent = trimmed.replace(/[\\/][^\\/]*$/, '');
  if (!parent) return isWindowsLocalPath(trimmed) ? `${trimmed.slice(0, 2)}\\` : '/';
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}

/** Breadcrumb targets for a local directory. POSIX paths get a leading "/" crumb. */
export function localBreadcrumbs(path: string): { label: string; path: string }[] {
  const trimmed = path.replace(/[\\/]+$/, '');
  if (!trimmed) return path.startsWith('/') ? [{ label: '/', path: '/' }] : [];
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return [];
  if (/^[A-Za-z]:$/.test(parts[0])) {
    return parts.map((label, index) =>
      index === 0
        ? { label, path: `${label}\\` }
        : { label, path: `${parts[0]}\\${parts.slice(1, index + 1).join('\\')}` },
    );
  }
  const crumbs = parts.map((label, index) => ({
    label,
    path: `/${parts.slice(0, index + 1).join('/')}`,
  }));
  return [{ label: '/', path: '/' }, ...crumbs];
}

/** Display label for a local directory, e.g. "Site" for C:\Work\Site or /srv/site. */
export function localPathLabel(path: string): string {
  if (path === '/' || /^[A-Za-z]:\\?$/.test(path)) return path;
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}
