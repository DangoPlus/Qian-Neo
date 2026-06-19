# Qian Neo Recreation Roadmap

This document tracks the Qianqian Jingting / TTPlayer 5.x recreation work against the current Electron implementation. The product goal is a local-first, offline desktop player that feels like the classic four-window TTPlayer experience while staying legally clean and maintainable.

## Progress Snapshot

| Area | Status | Current Evidence | Next Target |
| --- | --- | --- | --- |
| Desktop shell | In progress | Frameless Electron windows, tray, native menus, media keys, state restore, default layout reset | Tighten classic close/hide semantics and add more native menu coverage |
| Four-window layout | In progress | Main, playlist, lyrics, equalizer, and desktop lyrics windows sync through IPC snapshots; window creation and layout reset use shared skin manifest geometry; playlist, lyrics, and equalizer windows have compact per-window menus; named four-window layout presets can be saved, previewed, renamed, overwritten, applied, deleted, imported, exported, and shifted back into the current display work area when monitors change | Add per-monitor preset notes and optional snap groups |
| Playback | In progress | Local audio via `qian-media://`, FFmpeg WAV fallback via `qian-transcode://`, repeat/shuffle/seek/volume/balance | Add mpv-backed engine after classic UI work stabilizes |
| Library import | In progress | File/folder import, drag-drop import, M3U/M3U8/PLS import, CUE virtual tracks | Add SQLite library persistence and duplicate handling |
| Playlist UI | In progress | Synced playlist window with import/export, search, keyboard selection, context menu actions, multi-select delete, up/down move, double-click play, and drag reorder | Add persisted playlist view state and richer sort/group controls |
| Lyrics | In progress | Same-folder `.lrc` / `.txt`, seekable lyric rows, auto-centering, offset controls, font scaling, desktop lyric opacity/lock, saved display presets, user display preset rename/delete, and visual display preset cards | Add richer desktop lyric themes |
| Equalizer | In progress | 10-band Web Audio EQ, enable/bypass, preamp, built-in presets, user-saved presets, user preset rename/delete, visual preset cards with mini EQ curves, live analyzer-style spectrum feedback, spectrum/mirror/dots modes, peak hold, custom state, and synced equalizer window | Add analyzer color themes and peak decay controls |
| Skins | In progress | Three CSS-built classic-inspired skins plus local JSON manifest import/delete with visible validation summaries and warnings; the skin installer panel lists installed skins, source names, legal status, visual targets, window geometry, density metadata, copied licensed asset package metadata, integrity status, and asset-backed background CSS hooks used by both renderer and main-process window geometry | Add sprite-region mapping and richer per-window asset hooks |
| Conversion | In progress | Active-track conversion to WAV/MP3/FLAC/M4A with CUE slicing, output-folder based batch queue, per-item status, progress broadcasting, cancellation, persisted conversion history, failed-item retry, result reveal controls, configurable batch output naming, per-format encoder presets, estimated progress/ETA, exportable conversion logs, and a dedicated converter panel with queue/history item logs | Add true FFmpeg progress parsing and advanced encoder profiles |
| Verification | Basic | `npm run typecheck` passes | Add repeatable manual QA checklist and sample media matrix |

## Phase 1: Classic Surface

- Keep the main window as the playback state owner; panel windows continue to send commands and render snapshots.
- Make startup present a recognizable four-window TTPlayer workspace: main control, playlist, lyrics, and equalizer.
- Continue filling classic controls around sprite-region skin hooks, true FFmpeg progress parsing, advanced encoder profiles, and optional per-monitor layout preset metadata.
- Use built-in skin manifests as the path toward importable skins and installer-managed skin metadata.
- Preserve the current no-account, no-telemetry, local-only boundary.

## Phase 2: Library And Engine

- Add SQLite-backed library persistence once playlist behavior is stable.
- Add mpv-backed playback as an optional engine for stronger APE/CUE/TTA/WMA behavior.
- Add richer CUE editing and duplicate handling.
- Add true FFmpeg progress parsing and advanced encoder profiles after the converter panel settles.

## Acceptance Checklist

- `npm run typecheck` passes after every feature batch.
- Main window, playlist, lyrics, equalizer, and desktop lyrics can be opened, hidden, restored, moved, snapped, and relaunched with saved geometry.
- Playlist, lyrics, and equalizer windows expose their common actions from compact titlebar menus as well as inline controls.
- Four-window layout presets can capture the current arrangement, reopen/apply the arrangement later, and remove unwanted presets without editing `userData` files.
- Four-window layout presets show a compact arrangement preview before applying.
- Four-window layout presets can be imported from and exported to readable JSON files.
- Four-window layout presets can be renamed or overwritten from the UI, and off-screen presets are shifted back into the current display work area when applied.
- MP3/FLAC/M4A play natively; APE/TTA/WMA/MPC/AIFF/AU use FFmpeg fallback without blocking the UI indefinitely.
- CUE tracks display as individual virtual tracks, seek within their slice, and convert only their slice.
- Batch conversion can export the current playlist to a chosen folder, report progress while running, continue past failed items, cancel in-flight FFmpeg work, persist recent conversion history, reveal output results, and retry failed items.
- The converter panel exposes the active queue, recent history, per-item status, per-item errors, and result reveal controls without editing history files by hand.
- Batch conversion supports a configurable output naming template and exports recent conversion history to a readable JSON log.
- Conversion supports per-format encoder presets and a queue progress/ETA estimate in the converter panel.
- Lyrics load from same-folder `.lrc` or `.txt`, seek by line, and support visible offset adjustment.
- User EQ and lyric display presets can be saved, renamed, applied, and deleted without editing state files by hand.
- EQ and lyric display presets are visible as direct-select cards, including mini EQ curves and display scale/opacity/lock summaries.
- Equalizer window receives live analyser levels from the main Web Audio graph and renders spectrum feedback while playback is active.
- Equalizer analyzer supports multiple display modes plus optional peak hold, persisted with the rest of the local player state.
- Built-in and imported manifest skins switch without layout breakage, and each skin is represented by structured metadata rather than hardcoded labels only.
- Skin manifest import reports validation errors, inherited defaults, clamped geometry, and successful install/update status in the UI.
- The skin installer exposes installed-skin source, legal status, geometry, density, and visual target metadata before switching or removing a skin.
- Licensed skin manifests can declare relative asset files; the importer copies available files into Electron `userData`, records installed/missing asset metadata, SHA-256/size integrity status, exposes installed background assets as CSS hooks, reveals installed assets, and removes copied assets when the skin is removed.
- Playlist workflows cover import, export, drag-drop add, search, context menu actions, keyboard selection, multi-select delete, reorder, and active-track preservation.
- No unlicensed downloaded TTPlayer skin packages are committed or shipped unless separately verified.
