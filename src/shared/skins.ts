import type { BuiltInSkinId, SkinId, SkinManifest } from './types'

export type SkinDefinition = SkinManifest

const CLASSIC_MAIN = {
  width: 365,
  height: 200,
  minWidth: 340,
  minHeight: 190
}

const CLASSIC_PLAYLIST = {
  width: 430,
  height: 520,
  minWidth: 390,
  minHeight: 330
}

const CLASSIC_LYRICS = {
  width: 365,
  height: 270,
  minWidth: 340,
  minHeight: 210
}

const CLASSIC_EQUALIZER = {
  width: 365,
  height: 225,
  minWidth: 330,
  minHeight: 185
}

export const SKINS: SkinDefinition[] = [
  {
    manifestVersion: 1,
    id: 'myth-purple',
    name: '炫紫神话',
    sourceName: '炫紫神话',
    cssClass: 'skin-myth-purple',
    accent: '#a985ff',
    legalStatus: 'original-inspired',
    visualTarget: 'purple-black metallic shell, small LCD, cool cyan highlight',
    windows: {
      main: CLASSIC_MAIN,
      playlist: CLASSIC_PLAYLIST,
      lyrics: CLASSIC_LYRICS,
      equalizer: CLASSIC_EQUALIZER
    },
    density: {
      titlebarHeight: 22,
      trackRowHeight: 23,
      lyricLineHeight: 18
    }
  },
  {
    manifestVersion: 1,
    id: 'xp-silver',
    name: 'XP 银翼',
    sourceName: 'WinXP_Silver',
    cssClass: 'skin-xp-silver',
    accent: '#3775d6',
    legalStatus: 'original-inspired',
    visualTarget: 'silver-blue XP-era bevels and dense controls',
    windows: {
      main: CLASSIC_MAIN,
      playlist: CLASSIC_PLAYLIST,
      lyrics: CLASSIC_LYRICS,
      equalizer: CLASSIC_EQUALIZER
    },
    density: {
      titlebarHeight: 22,
      trackRowHeight: 23,
      lyricLineHeight: 18
    }
  },
  {
    manifestVersion: 1,
    id: 'wood-ttplayer',
    name: '木纹经典',
    sourceName: 'Wood TTPlayer',
    cssClass: 'skin-wood-ttplayer',
    accent: '#e7ad58',
    legalStatus: 'original-inspired',
    visualTarget: 'brown wood texture, warm chrome, dark LCD',
    windows: {
      main: CLASSIC_MAIN,
      playlist: CLASSIC_PLAYLIST,
      lyrics: CLASSIC_LYRICS,
      equalizer: CLASSIC_EQUALIZER
    },
    density: {
      titlebarHeight: 22,
      trackRowHeight: 23,
      lyricLineHeight: 18
    }
  }
]

export function isSkinId(value: unknown): value is SkinId {
  return isBuiltInSkinId(value) || (typeof value === 'string' && /^user-[a-z0-9-]+$/i.test(value))
}

export function isBuiltInSkinId(value: unknown): value is BuiltInSkinId {
  return typeof value === 'string' && SKINS.some((skin) => skin.id === value)
}

export function getSkinManifest(skin: unknown): SkinManifest {
  return SKINS.find((item) => item.id === skin) || SKINS[0]
}

export function getBuiltInSkinCssClass(value: unknown): string {
  const fallback = SKINS[0]
  const skin = SKINS.find((item) => item.id === value || item.cssClass === value) || fallback
  return skin.cssClass
}
