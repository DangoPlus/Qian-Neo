# TTPlayer Skin References

This folder records visual references for the Qian Neo TTPlayer 5.x recreation.

The skin packages, screenshots, and extracted assets are intentionally local-only
and ignored by git. They are used as design references only and must not be
bundled into the app unless their licensing is separately verified.

## Source Notes

- The TTPlayer 5.9.5 help page describes the default UI as four windows: main
  control, lyrics, playlist, and equalizer.
- The official skin listing names classic skins such as `炫紫神话`,
  `XPower3.0_深渊版`, `WinXP_Silver`, `MetalQ V1.1`, `Future 1.5版`,
  `AREI酷炫LCD多彩版`, and `清心系列3.0`.
- The older 4.6.8 skin page lists `Wood TTPlayer`.
- TTPlayer skin packages use `.skn`, `.zip`, or `.rar`, and the skin authoring
  guide describes bitmap resources plus XML coordinate/layout metadata.

## Local-Only Folders

- `packages/`: downloaded `.skn`, `.zip`, or `.rar` skin packages.
- `screenshots/`: screenshots captured from source pages or extracted skins.
- `extracted/`: unpacked skin resources for design inspection.

The first implementation pass should continue even when direct downloads fail.
When `ttplayer.co` is unavailable, use the Wayback Machine links recorded in
`manifest.json` to recover page screenshots or original package links later.
