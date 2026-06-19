export type BuiltInSkinId = 'myth-purple' | 'xp-silver' | 'wood-ttplayer'

export type SkinId = BuiltInSkinId | `user-${string}`

export type PlaybackMode = 'order' | 'repeat-all' | 'repeat-one' | 'shuffle'

export type ConversionFormat = 'wav' | 'mp3' | 'flac' | 'm4a'

export type ConversionEncoderPresetId =
  | 'wav-pcm16'
  | 'wav-pcm24'
  | 'mp3-small'
  | 'mp3-standard'
  | 'mp3-high'
  | 'flac-fast'
  | 'flac-balanced'
  | 'flac-archive'
  | 'm4a-small'
  | 'm4a-standard'
  | 'm4a-high'

export type ConversionLogExportResult = {
  ok: boolean
  outputPath?: string
  error?: string
}

export type BuiltInEqualizerPresetId = 'flat' | 'pop' | 'rock' | 'vocal' | 'bass' | 'custom'

export type EqualizerPresetId = BuiltInEqualizerPresetId | `user-${string}`

export type EqAnalyzerMode = 'spectrum' | 'mirror' | 'dots'

export type LyricDisplayPresetId = 'standard' | 'large' | 'compact' | `user-${string}`

export type MoveDirection = 'up' | 'down' | 'top' | 'bottom'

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
  | 'reset-layout'
  | 'cycle-skin'
  | 'play-track'
  | 'clear-playlist'
  | 'remove-track'
  | 'remove-tracks'
  | 'move-track'
  | 'move-tracks'
  | 'reset-eq'
  | 'set-eq-band'
  | 'set-eq-enabled'
  | 'set-eq-preamp'
  | 'set-eq-analyzer-mode'
  | 'set-eq-peak-hold-enabled'
  | 'apply-eq-preset'
  | 'save-eq-preset'
  | 'rename-eq-preset'
  | 'delete-eq-preset'
  | 'set-lyric-offset'
  | 'adjust-lyric-offset'
  | 'set-lyric-font-scale'
  | 'set-desktop-lyrics-opacity'
  | 'set-desktop-lyrics-locked'
  | 'apply-lyric-display-preset'
  | 'save-lyric-display-preset'
  | 'rename-lyric-display-preset'
  | 'delete-lyric-display-preset'
  | 'seek'

export type PlayerCommandMessage = {
  command: PlayerCommand
  trackId?: string
  trackIds?: string[]
  targetTrackId?: string
  insertAfter?: boolean
  direction?: MoveDirection
  seekTime?: number
  bandIndex?: number
  gain?: number
  enabled?: boolean
  eqAnalyzerMode?: EqAnalyzerMode
  eqPeakHoldEnabled?: boolean
  eqPresetId?: EqualizerPresetId
  preamp?: number
  presetId?: string
  presetName?: string
  lyricOffset?: number
  lyricDelta?: number
  lyricFontScale?: number
  desktopLyricsOpacity?: number
  desktopLyricsLocked?: boolean
  lyricDisplayPresetId?: LyricDisplayPresetId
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

export type ConversionQueueItemStatus = 'pending' | 'running' | 'done' | 'failed' | 'canceled'

export type ConversionQueueStatus = 'idle' | 'running' | 'canceling' | 'finished' | 'canceled' | 'failed'

export type ConversionQueueItem = {
  id: string
  trackId: string
  title: string
  fileName: string
  format: ConversionFormat
  outputPath: string
  status: ConversionQueueItemStatus
  progress?: number
  processedSeconds?: number
  etaSeconds?: number
  speed?: string
  bitrate?: string
  error?: string
}

export type ConversionQueueSnapshot = {
  status: ConversionQueueStatus
  format: ConversionFormat | null
  outputDir: string | null
  namingTemplate?: string
  encoderPresetId?: ConversionEncoderPresetId
  total: number
  completed: number
  failed: number
  currentIndex: number
  items: ConversionQueueItem[]
  progress?: number
  etaSeconds?: number
  speed?: string
  startedAt?: number
  finishedAt?: number
  error?: string
}

export type ConversionHistoryEntry = {
  id: string
  status: Exclude<ConversionQueueStatus, 'idle' | 'running' | 'canceling'>
  format: ConversionFormat | null
  outputDir: string | null
  namingTemplate?: string
  encoderPresetId?: ConversionEncoderPresetId
  total: number
  completed: number
  failed: number
  startedAt?: number
  finishedAt: number
  items: ConversionQueueItem[]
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

export type EqualizerPreset = {
  id: EqualizerPresetId
  name: string
  gains: number[]
  preamp?: number
  enabled?: boolean
  isUser?: boolean
}

export type LyricDisplayPreset = {
  id: LyricDisplayPresetId
  name: string
  lyricFontScale: number
  desktopLyricsOpacity: number
  desktopLyricsLocked: boolean
  isUser?: boolean
}

export type DesktopLyricPayload = {
  skin: SkinId
  title: string
  artist: string
  line: string
  previousLine: string
  nextLine: string
  isPlaying: boolean
  opacity: number
  locked: boolean
}

export type PanelWindowKind = 'playlist' | 'lyrics' | 'equalizer'

export type PanelWindowSnapshot = {
  skin: SkinId
  tracks: AudioTrack[]
  activeTrackId: string | null
  activeLyricIndex: number
  lyrics: LyricLine[]
  eqBands: EqualizerBand[]
  eqAnalyzerLevels: number[]
  eqAnalyzerPeaks: number[]
  eqAnalyzerMode: EqAnalyzerMode
  eqPeakHoldEnabled: boolean
  eqEnabled: boolean
  eqPresetId: EqualizerPresetId
  eqPreamp: number
  userEqPresets: EqualizerPreset[]
  lyricOffset: number
  lyricFontScale: number
  lyricDisplayPresetId: LyricDisplayPresetId
  userLyricDisplayPresets: LyricDisplayPreset[]
  desktopLyricsOpacity: number
  desktopLyricsLocked: boolean
  isPlaying: boolean
  currentTime: number
  duration: number
  title: string
  artist: string
}

export type QianAppState = {
  schemaVersion?: number
  tracks: AudioTrack[]
  activeTrackId: string | null
  skin: SkinId
  volume: number
  balance: number
  mode: PlaybackMode
  eqBands: EqualizerBand[]
  eqEnabled?: boolean
  eqPresetId?: EqualizerPresetId
  eqPreamp?: number
  eqAnalyzerMode?: EqAnalyzerMode
  eqPeakHoldEnabled?: boolean
  userEqPresets?: EqualizerPreset[]
  lyricOffset: number
  lyricFontScale?: number
  lyricDisplayPresetId?: LyricDisplayPresetId
  userLyricDisplayPresets?: LyricDisplayPreset[]
  desktopLyricsOpacity?: number
  desktopLyricsLocked?: boolean
  showMini: boolean
  lastPosition: number
}

export type SkinWindowGeometry = {
  width: number
  height: number
  minWidth: number
  minHeight: number
}

export type SkinAssetRole = 'background' | 'sprite' | 'font' | 'cursor' | 'other'
export type SkinAssetIntegrityStatus = 'unchecked' | 'verified' | 'mismatch' | 'missing'
export type SkinAssetPackageIntegrityStatus = 'unchecked' | 'verified' | 'mismatch' | 'incomplete'

export type SkinAssetFile = {
  role: SkinAssetRole
  sourceName: string
  targetName?: string
  installedPath?: string
  url?: string
  size?: number
  expectedSize?: number
  sha256?: string
  expectedSha256?: string
  integrity?: SkinAssetIntegrityStatus
}

export type SkinAssetPackage = {
  status: 'none' | 'declared' | 'installed' | 'partial' | 'missing'
  integrityStatus?: SkinAssetPackageIntegrityStatus
  copiedAt?: number
  files: SkinAssetFile[]
}

export type SkinManifest = {
  manifestVersion: 1
  id: SkinId
  name: string
  sourceName: string
  cssClass: string
  accent: string
  legalStatus: 'original-inspired' | 'licensed-assets-required'
  visualTarget: string
  assetPackage?: SkinAssetPackage
  isUser?: boolean
  windows: Record<'main' | PanelWindowKind, SkinWindowGeometry>
  density: {
    titlebarHeight: number
    trackRowHeight: number
    lyricLineHeight: number
  }
}

export type SkinImportResult = {
  ok: boolean
  skin?: SkinManifest
  summary?: string
  warnings?: string[]
  error?: string
}

export type ClassicWindowRole = 'main' | `panel-${PanelWindowKind}`

export type ClassicDragPointer = {
  screenX: number
  screenY: number
}

export type ClassicWindowBounds = {
  x: number
  y: number
  width: number
  height: number
  isMaximized?: boolean
}

export type ClassicLayoutDisplay = {
  id?: number
  label?: string
  scaleFactor?: number
  workArea?: ClassicWindowBounds
}

export type ClassicLayoutPreset = {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  skinId: SkinId
  display?: ClassicLayoutDisplay
  bounds: Record<ClassicWindowRole, ClassicWindowBounds>
}

export type LayoutPresetTransferResult = {
  ok: boolean
  presets?: ClassicLayoutPreset[]
  summary?: string
  error?: string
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
    convertTrack: (track: AudioTrack, format: ConversionFormat, encoderPresetId?: ConversionEncoderPresetId) => Promise<ConversionResult>
    startBatch: (
      tracks: AudioTrack[],
      format: ConversionFormat,
      namingTemplate?: string,
      encoderPresetId?: ConversionEncoderPresetId
    ) => Promise<ConversionQueueSnapshot>
    retryBatch: (
      tracks: AudioTrack[],
      format: ConversionFormat,
      outputDir: string,
      namingTemplate?: string,
      encoderPresetId?: ConversionEncoderPresetId
    ) => Promise<ConversionQueueSnapshot>
    cancelBatch: () => Promise<ConversionQueueSnapshot>
    getBatchSnapshot: () => Promise<ConversionQueueSnapshot>
    listHistory: () => Promise<ConversionHistoryEntry[]>
    clearHistory: () => Promise<boolean>
    exportHistory: () => Promise<ConversionLogExportResult>
    revealPath: (targetPath: string) => Promise<boolean>
    onBatchUpdate: (callback: (snapshot: ConversionQueueSnapshot) => void) => () => void
  }
  settings: {
    load: () => Promise<QianAppState | null>
    save: (state: QianAppState) => Promise<boolean>
    reveal: () => Promise<void>
  }
  skins: {
    list: () => Promise<SkinManifest[]>
    importManifest: () => Promise<SkinImportResult>
    remove: (skinId: SkinId) => Promise<boolean>
    revealAssets: (skinId: SkinId) => Promise<boolean>
  }
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<boolean>
    close: () => Promise<void>
    toggleAlwaysOnTop: () => Promise<boolean>
    resetClassicLayout: () => Promise<boolean>
    listLayoutPresets: () => Promise<ClassicLayoutPreset[]>
    saveLayoutPreset: (name: string) => Promise<ClassicLayoutPreset | null>
    renameLayoutPreset: (presetId: string, name: string) => Promise<ClassicLayoutPreset | null>
    overwriteLayoutPreset: (presetId: string) => Promise<ClassicLayoutPreset | null>
    applyLayoutPreset: (presetId: string) => Promise<boolean>
    deleteLayoutPreset: (presetId: string) => Promise<boolean>
    importLayoutPresets: () => Promise<LayoutPresetTransferResult>
    exportLayoutPreset: (presetId: string) => Promise<LayoutPresetTransferResult>
    startClassicDrag: (role: ClassicWindowRole, pointer: ClassicDragPointer) => void
    updateClassicDrag: (pointer: ClassicDragPointer) => void
    endClassicDrag: () => void
    cancelClassicDrag: () => void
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
