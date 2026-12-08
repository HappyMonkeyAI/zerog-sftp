# ZeroG SFTP

A standalone, two-pane SFTP client for Windows and Linux.

ZeroG SFTP drives the OpenSSH `sftp` client you already have installed, so your
existing `~/.ssh/config`, `ssh-agent`, identity files, and `known_hosts` keep
working exactly as they do from the terminal. There is no separate credential
store: passwords, passphrases, and host-key confirmations are asked for in the
app and never persisted. Local paths follow the platform: `C:\...` on Windows and
`/home/...` on Linux — breadcrumbs, parent navigation, uploads and local
favourites all use the native separator.

## Features

- **Profile discovery** from `~/.ssh/config`, plus manual `user@host` targets.
- **Two-pane explorer** with Details, Icons, and Thumbnails views. `Ctrl` +
  mouse wheel zooms the icon and thumbnail views.
- **Image thumbnails** for remote files, fetched over SFTP and cached on disk.
- **Transfers** as a sequential queue with per-item progress, queue position,
  and cancellation. Folders transfer recursively.
- **Directory favourites**: local and remote paths, with remote entries scoped to
  the SSH target they were saved from.
- **Remote file operations**: create directory, rename, delete.
- **Selection and sorting**: click to select, `Shift`-click for a range, sort by
  name or date with directories grouped together.
- **Hidden files** are hidden by default; a toolbar toggle reveals them in both
  panes at once.
- **Update notifications**: notify-only release checks through the official
  GitHub Releases page.

## Requirements

- Windows 10 (1809 or later), Windows 11, or a 64-bit Linux desktop
  (Ubuntu 22.04+/24.04, Debian 12+, Deepin 25 and similar distributions).
- The OpenSSH client. Windows ships `sftp.exe` at
  `%SystemRoot%\System32\OpenSSH\sftp.exe`; if it is missing, install the
  "OpenSSH Client" optional feature. On Linux install the distro package, e.g.
  `sudo apt install openssh-client` (preinstalled on Ubuntu and Deepin).
- Node.js 20 or later for development.

## Getting started

```text
npm install
npm run build
npm start
```

`npm run ci` runs the full verification used by continuous integration:
typecheck, tests, then a production build.

## Packaging

```text
npm run dist:dir       # Windows unpacked directory
npm run dist:portable  # Windows portable .exe
npm run dist:linux     # Linux AppImage + .deb
```

The Linux build produces an x64 AppImage and Debian package (installs on Ubuntu
22.04+, Debian 12+ and Deepin 25). `node-pty` is a native module and must be
rebuilt against Electron's ABI for a packaged build to work. Automatic rebuild
is currently disabled in the `electron-builder` configuration because it
requires Visual Studio's Spectre-mitigated libraries (`MSB8040`) on Windows;
native modules are unpacked from the asar archive on every platform. Treat the
generated artifacts as structural packaging output until `node-pty` is rebuilt
and a packaged transfer has been exercised end to end.

## Updates

A packaged build checks GitHub releases about eight seconds after launch. The
**Updates** control in the title bar lets you switch startup checks off, check
manually, and clear a skipped version. When a newer release exists, the prompt
offers:

- **Open download page**
- **Later**
- **Skip this version**

ZeroG SFTP never downloads, installs, or replaces itself. The release link is
sanitized to the official HTTPS `github.com/HappyMonkeyAI/ZeroG-SFTP` release
page, and development or npm-installed builds do not check.

## How it works

- The Electron main process spawns the system `sftp` binary through `node-pty`
  and writes commands once the `sftp>` prompt appears. Progress percentages are
  parsed from the PTY stream.
- The renderer is sandboxed: `contextIsolation` on, `nodeIntegration` off, a
  narrow preload bridge, and a restrictive Content Security Policy. Filesystem
  and network access only happen in the main process.
- Paths are validated in the main process before they reach the shell. Remote
  paths reject quotes, glob characters, and control characters; local paths
  reject the characters that would break sftp's argument quoting. On Windows the
  stricter set also remains in place, while POSIX filenames keep their legal
  backslashes and brackets.

## Project layout

```text
src/main/       Electron main process and the preload bridge
src/renderer/   React UI
src/shared/     SSH config parsing and the IPC contract
tests/          Vitest suites
scripts/        Build helpers
```

## Limitations

- Linux support relies on the distro OpenSSH `sftp` binary; there is no bundled
  SSH implementation. macOS is not a packaging target yet.
- Transfers run one item at a time. Mutations are not queued.
- No built-in key management; use `ssh-agent` and your SSH config.
- Update support is notify-only; automatic installation remains deferred until
  packaged transfers are validated.

## Contributing

Issues and pull requests are welcome. Run `npm run ci` before opening a pull
request, and keep the preload bridge, the main-process handlers, and
`src/shared/types.d.ts` in sync — a test enforces that parity.

## License

MIT — see [LICENSE](LICENSE).

Copyright (c) 2026 Stephen Phillips and HappyMonkeyAI.
