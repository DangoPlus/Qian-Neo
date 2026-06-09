# Qian Neo

Qian Neo is a local-first Electron desktop music player built as a modern tribute to the classic Qianqian Jingting 5.x experience. The app is intentionally offline: no ads, no telemetry, no account system, and no online music dependency.

## Current Surface

- Electron + React + TypeScript desktop app.
- Local file and folder import.
- Local playback through privileged `qian-media://` and `qian-transcode://` protocols.
- Playlist, search, repeat modes, shuffle, volume, balance, and local state restore.
- Native desktop menu, tray controls, and global media key shortcuts.
- M3U/M3U8/PLS playlist import, M3U8 export, and CUE sheet expansion into virtual tracks.
- Durable local state stored in Electron `userData` as `qian-neo-state.json`, with legacy fallback migration.
- Same-folder `.lrc` / `.txt` lyric loading with seekable lyric lines.
- Independent always-on-top desktop lyrics window.
- Independent classic playlist, lyrics, and equalizer windows synced with the main player.
- Classic windows remember their geometry in `qian-neo-window-layout.json` and snap to each other or screen edges while moving.
- 10-band Web Audio equalizer.
- Bundled/local FFmpeg fallback for classic formats that Chromium cannot decode natively, such as APE, TTA, WMA, MPC, AIFF, and AU.
- FFmpeg fallback writes seekable WAV files into `transcode-cache`, keyed by source path, size, and mtime, with a 2GB cleanup cap.
- Local format conversion for the active track to WAV, MP3, FLAC, or M4A, including CUE virtual-track time slicing.
- Three built-in classic skins:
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

- Replace browser audio fallback with an mpv-backed engine for fuller APE/CUE/TTA behavior.
- Add SQLite library persistence, smart duplicate handling, and richer CUE metadata editing.
- Add richer skin asset manifests and per-skin window geometry presets.
- Add skin manifest import so classic-inspired skins can be installed without code changes.
- Add batch conversion queue and conversion progress reporting.

## License Notes

`ffmpeg-static` is included to improve local classic-format playback and is licensed GPL-3.0-or-later. Distribution builds must preserve the relevant FFmpeg license notices.
