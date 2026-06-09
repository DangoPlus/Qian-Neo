export type SkinId = 'myth-purple' | 'xp-silver' | 'wood-ttplayer'

export type PlaybackMode = 'order' | 'repeat-all' | 'repeat-one' | 'shuffle'

export type ConversionFormat = 'wav' | 'mp3' | 'flac' | 'm4a'

export type PlayerCommand =
  | 'open-files'
  | 'open-folder'
  | 'import-playlist'
  | 'export-playlist'
  | 'toggle-play'
  | 'previous'
  | 'next'
  | 'toggle-mini'
  | 'show-desktop-lyrics'
  | 'show-playlist-window'
  | 'show-lyrics-window'
  | 'show-equalizer-window'
  | 'cycle-skin'
  | 'play-track'
  | 'clear-playlist'
  | 'remove-track'
  | 'reset-eq'
  | 'set-eq-band'
  | 'seek'

export type PlayerCommandMessage = {
  command: PlayerCommand
  trackId?: string
  seekTime?: number
  bandIndex?: number
  gain?: number
}

export type AudioTrack = {
  id: string
  path: string
  fileName: string
  title: string
  artist: string
  album: string
  duration: number
  ext: string
  size: number
  mtime: number
  coverDataUrl?: string
  playbackPath?: string
  cueSheetPath?: string
  cueTrackNumber?: number
  cueStart?: number
  cueEnd?: number
}

export type ConversionResult = {
  ok: boolean
  outputPath?: string
  error?: string
}

export type LyricPayload = {
  sourcePath: string | null
  raw: string
}

export type LyricLine = {
  time: number
  text: string
}

export type EqualizerBand = {
  frequency: number
  gain: number
}

export type DesktopLyricPayload = {
  skin: SkinId
  title: string
  artist: string
  line: string
  previousLine: string
  nextLine: string
  isPlaying: boolean
}

export type PanelWindowKind = 'playlist' | 'lyrics' | 'equalizer'

export type PanelWindowSnapshot = {
  skin: SkinId
  tracks: AudioTrack[]
  activeTrackId: string | null
  activeLyricIndex: number
  lyrics: LyricLine[]
  eqBands: EqualizerBand[]
  isPlaying: boolean
  currentTime: number
  duration: number
  title: string
  artist: string
}

export type QianAppState = {
  tracks: AudioTrack[]
  activeTrackId: string | null
  skin: SkinId
  volume: number
  balance: number
  mode: PlaybackMode
  eqBands: EqualizerBand[]
  lyricOffset: number
  showMini: boolean
  lastPosition: number
}

export type QianApi = {
  library: {
    chooseFiles: () => Promise<AudioTrack[]>
    chooseFolder: () => Promise<AudioTrack[]>
    inspectPaths: (paths: string[]) => Promise<AudioTrack[]>
    importPlaylist: () => Promise<AudioTrack[]>
    exportPlaylist: (tracks: AudioTrack[]) => Promise<boolean>
  }
  lyrics: {
    readNearTrack: (trackPath: string) => Promise<LyricPayload>
  }
  media: {
    url: (trackPath: string, ext?: string) => string
  }
  converter: {
    convertTrack: (track: AudioTrack, format: ConversionFormat) => Promise<ConversionResult>
  }
  settings: {
    load: () => Promise<QianAppState | null>
    save: (state: QianAppState) => Promise<boolean>
    reveal: () => Promise<void>
  }
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<boolean>
    close: () => Promise<void>
    toggleAlwaysOnTop: () => Promise<boolean>
  }
  player: {
    sendCommand: (message: PlayerCommandMessage) => Promise<void>
    onCommand: (callback: (message: PlayerCommandMessage) => void) => () => void
  }
  desktopLyrics: {
    show: () => Promise<boolean>
    hide: () => Promise<void>
    update: (payload: DesktopLyricPayload) => Promise<void>
    onUpdate: (callback: (payload: DesktopLyricPayload) => void) => () => void
  }
  panels: {
    show: (kind: PanelWindowKind) => Promise<boolean>
    toggle: (kind: PanelWindowKind) => Promise<boolean>
    isVisible: (kind: PanelWindowKind) => Promise<boolean>
    update: (snapshot: PanelWindowSnapshot) => Promise<void>
    onUpdate: (callback: (snapshot: PanelWindowSnapshot) => void) => () => void
  }
}
