# Qian Neo

Qian Neo is a local-first Electron desktop music player built as a modern tribute to the classic Qianqian Jingting 5.x experience. The app is intentionally offline: no ads, no telemetry, no account system, and no online music dependency.

## Current Surface

- Electron + React + TypeScript desktop app.
- Local file and folder import.
- Local playback through privileged `qian-media://` and `qian-transcode://` protocols.
- Playlist search, keyboard selection, context menu actions, multi-select delete, reorder controls, repeat modes, shuffle, volume, balance, and local state restore.
- Native desktop menu, tray controls, and global media key shortcuts.
- M3U/M3U8/PLS playlist import, M3U8 export, and CUE sheet expansion into virtual tracks.
- Durable local state stored in Electron `userData` as `qian-neo-state.json`, with legacy fallback migration.
- Same-folder `.lrc` / `.txt` lyric loading with seekable, offset-adjustable lyric lines, visual display preset cards, saved display presets, and user preset renaming.
- Independent always-on-top desktop lyrics window with lock and opacity controls.
- Independent classic playlist, lyrics, and equalizer windows synced with the main player, each with compact titlebar menus for common actions.
- Classic windows remember their geometry in `qian-neo-window-layout.json`, snap to each other or screen edges while moving, can reset to the skin-defined default four-window layout, and support named four-window layout presets with compact previews, rename/overwrite, monitor-change recovery, and JSON import/export.
- 10-band Web Audio equalizer with bypass, preamp, built-in presets, visual mini-curve preset cards, live spectrum/mirror/dots analyzer modes, peak hold, and user-saved/renamable presets.
- Bundled/local FFmpeg fallback for classic formats that Chromium cannot decode natively, such as APE, TTA, WMA, MPC, AIFF, and AU.
- FFmpeg fallback writes seekable WAV files into `transcode-cache`, keyed by source path, size, and mtime, with a 2GB cleanup cap.
- Local format conversion for the active track or the full playlist to WAV, MP3, FLAC, or M4A, including CUE virtual-track time slicing, batch progress, cancellation, recent history, failed-item retry, result reveal, configurable batch output naming, per-format encoder presets, queue progress/ETA estimates, JSON log export, and a converter panel with per-item queue/history logs.
- Three built-in classic skins represented by structured manifests, plus a compact skin installer for local JSON manifest import, optional licensed asset package copying, SHA-256/size integrity review, asset-backed background hooks, removal, and source/legal/geometry review:
  - `炫紫神话 Neo`
  - `WinXP 银翼`
  - `Wood TTPlayer`

## Commands

```bash
npm install
npm run dev
npm run build
npm run package
npm run dist
python3 scripts/generate_icons.py
```

## Roadmap

The live recreation plan is tracked in [docs/recreation-roadmap.md](docs/recreation-roadmap.md). In short, the remaining classic-surface work is richer sprite-region skin hooks, optional per-monitor layout metadata, true FFmpeg progress parsing, and advanced encoder profiles. The later phase adds SQLite library persistence, an optional mpv-backed engine, and richer CUE editing.

See [docs/skin-manifest-example.json](docs/skin-manifest-example.json) for the supported local skin manifest shape. Imported manifests are stored in Electron `userData`, inherit one of the bundled CSS skins, and may copy declared relative asset files from the manifest folder into `userData`; asset entries can include optional `sha256` / `expectedSha256` and `size` / `expectedSize` fields for install-time integrity checks. No third-party skin packages are bundled by default.

## License Notes

`ffmpeg-static` is included to improve local classic-format playback and is licensed GPL-3.0-or-later. Distribution builds must preserve the relevant FFmpeg license notices.
