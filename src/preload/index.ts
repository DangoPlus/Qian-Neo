import { contextBridge, ipcRenderer } from 'electron'
import type {
  AudioTrack,
  ClassicDragPointer,
  ClassicLayoutPreset,
  ClassicWindowRole,
  ConversionEncoderPresetId,
  ConversionFormat,
  ConversionHistoryEntry,
  ConversionLogExportResult,
  ConversionQueueSnapshot,
  ConversionResult,
  DesktopLyricPayload,
  LayoutPresetTransferResult,
  LyricPayload,
  PanelWindowKind,
  PanelWindowSnapshot,
  PlayerCommand,
  PlayerCommandMessage,
  QianApi,
  QianAppState,
  SkinId,
  SkinImportResult,
  SkinManifest
} from '../shared/types'

const NATIVE_AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'wave', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'mp4'])

function getExtension(trackPath: string, explicitExtension?: string): string {
  if (explicitExtension && explicitExtension.toLowerCase() !== 'cue') {
    return explicitExtension.toLowerCase().replace(/^\./, '')
  }

  const cleanPath = trackPath.split(/[?#]/, 1)[0] || trackPath
  const extension = cleanPath.match(/\.([^.\\/]+)$/)
  return extension?.[1]?.toLowerCase() || ''
}

function encodeMediaPath(trackPath: string): string {
  return Buffer.from(trackPath, 'utf8').toString('base64url')
}

function mediaUrl(trackPath: string, ext?: string): string {
  const protocol = NATIVE_AUDIO_EXTENSIONS.has(getExtension(trackPath, ext)) ? 'qian-media' : 'qian-transcode'
  return `${protocol}://local/${encodeMediaPath(trackPath)}`
}

const api: QianApi = {
  library: {
    chooseFiles: () => ipcRenderer.invoke('library:choose-files') as Promise<AudioTrack[]>,
    chooseFolder: () => ipcRenderer.invoke('library:choose-folder') as Promise<AudioTrack[]>,
    inspectPaths: (paths: string[]) => ipcRenderer.invoke('library:inspect-paths', paths) as Promise<AudioTrack[]>,
    importPlaylist: () => ipcRenderer.invoke('playlist:import') as Promise<AudioTrack[]>,
    exportPlaylist: (tracks: AudioTrack[]) => ipcRenderer.invoke('playlist:export-m3u', tracks) as Promise<boolean>
  },
  lyrics: {
    readNearTrack: (trackPath: string) =>
      ipcRenderer.invoke('lyrics:read-near-track', trackPath) as Promise<LyricPayload>
  },
  media: {
    url: mediaUrl
  },
  converter: {
    convertTrack: (track: AudioTrack, format: ConversionFormat, encoderPresetId?: ConversionEncoderPresetId) =>
      ipcRenderer.invoke('converter:convert-track', track, format, encoderPresetId) as Promise<ConversionResult>,
    startBatch: (
      tracks: AudioTrack[],
      format: ConversionFormat,
      namingTemplate?: string,
      encoderPresetId?: ConversionEncoderPresetId
    ) =>
      ipcRenderer.invoke('converter:start-batch', tracks, format, namingTemplate, encoderPresetId) as Promise<ConversionQueueSnapshot>,
    retryBatch: (
      tracks: AudioTrack[],
      format: ConversionFormat,
      outputDir: string,
      namingTemplate?: string,
      encoderPresetId?: ConversionEncoderPresetId
    ) =>
      ipcRenderer.invoke('converter:retry-batch', tracks, format, outputDir, namingTemplate, encoderPresetId) as Promise<ConversionQueueSnapshot>,
    cancelBatch: () => ipcRenderer.invoke('converter:cancel-batch') as Promise<ConversionQueueSnapshot>,
    getBatchSnapshot: () => ipcRenderer.invoke('converter:batch-snapshot') as Promise<ConversionQueueSnapshot>,
    listHistory: () => ipcRenderer.invoke('converter:list-history') as Promise<ConversionHistoryEntry[]>,
    clearHistory: () => ipcRenderer.invoke('converter:clear-history') as Promise<boolean>,
    exportHistory: () => ipcRenderer.invoke('converter:export-history') as Promise<ConversionLogExportResult>,
    revealPath: (targetPath: string) => ipcRenderer.invoke('converter:reveal-path', targetPath) as Promise<boolean>,
    onBatchUpdate: (callback: (snapshot: ConversionQueueSnapshot) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, snapshot: ConversionQueueSnapshot) => {
        callback(snapshot)
      }
      ipcRenderer.on('converter:batch-update', listener)
      return () => ipcRenderer.removeListener('converter:batch-update', listener)
    }
  },
  settings: {
    load: () => ipcRenderer.invoke('settings:load') as Promise<QianAppState | null>,
    save: (state: QianAppState) => ipcRenderer.invoke('settings:save', state) as Promise<boolean>,
    reveal: () => ipcRenderer.invoke('settings:reveal') as Promise<void>
  },
  skins: {
    list: () => ipcRenderer.invoke('skins:list') as Promise<SkinManifest[]>,
    importManifest: () => ipcRenderer.invoke('skins:import-manifest') as Promise<SkinImportResult>,
    remove: (skinId: SkinId) => ipcRenderer.invoke('skins:remove', skinId) as Promise<boolean>,
    revealAssets: (skinId: SkinId) => ipcRenderer.invoke('skins:reveal-assets', skinId) as Promise<boolean>
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize') as Promise<void>,
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize') as Promise<boolean>,
    close: () => ipcRenderer.invoke('window:close') as Promise<void>,
    toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggle-always-on-top') as Promise<boolean>,
    resetClassicLayout: () => ipcRenderer.invoke('window:reset-classic-layout') as Promise<boolean>,
    listLayoutPresets: () => ipcRenderer.invoke('window:list-layout-presets') as Promise<ClassicLayoutPreset[]>,
    saveLayoutPreset: (name: string) =>
      ipcRenderer.invoke('window:save-layout-preset', name) as Promise<ClassicLayoutPreset | null>,
    renameLayoutPreset: (presetId: string, name: string) =>
      ipcRenderer.invoke('window:rename-layout-preset', presetId, name) as Promise<ClassicLayoutPreset | null>,
    overwriteLayoutPreset: (presetId: string) =>
      ipcRenderer.invoke('window:overwrite-layout-preset', presetId) as Promise<ClassicLayoutPreset | null>,
    applyLayoutPreset: (presetId: string) =>
      ipcRenderer.invoke('window:apply-layout-preset', presetId) as Promise<boolean>,
    deleteLayoutPreset: (presetId: string) =>
      ipcRenderer.invoke('window:delete-layout-preset', presetId) as Promise<boolean>,
    importLayoutPresets: () =>
      ipcRenderer.invoke('window:import-layout-presets') as Promise<LayoutPresetTransferResult>,
    exportLayoutPreset: (presetId: string) =>
      ipcRenderer.invoke('window:export-layout-preset', presetId) as Promise<LayoutPresetTransferResult>,
    startClassicDrag: (role: ClassicWindowRole, pointer: ClassicDragPointer) =>
      ipcRenderer.send('window:start-classic-drag', role, pointer),
    updateClassicDrag: (pointer: ClassicDragPointer) => ipcRenderer.send('window:update-classic-drag', pointer),
    endClassicDrag: () => ipcRenderer.send('window:end-classic-drag'),
    cancelClassicDrag: () => ipcRenderer.send('window:cancel-classic-drag')
  },
  player: {
    sendCommand: (message: PlayerCommandMessage) => ipcRenderer.invoke('player:send-command', message) as Promise<void>,
    onCommand: (callback: (message: PlayerCommandMessage) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, message: PlayerCommand | PlayerCommandMessage) => {
        callback(typeof message === 'string' ? { command: message } : message)
      }
      ipcRenderer.on('player:command', listener)
      return () => ipcRenderer.removeListener('player:command', listener)
    }
  },
  desktopLyrics: {
    show: () => ipcRenderer.invoke('desktop-lyrics:show') as Promise<boolean>,
    hide: () => ipcRenderer.invoke('desktop-lyrics:hide') as Promise<void>,
    update: (payload: DesktopLyricPayload) =>
      ipcRenderer.invoke('desktop-lyrics:update', payload) as Promise<void>,
    onUpdate: (callback: (payload: DesktopLyricPayload) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: DesktopLyricPayload) => callback(payload)
      ipcRenderer.on('desktop-lyrics:update', listener)
      return () => ipcRenderer.removeListener('desktop-lyrics:update', listener)
    }
  },
  panels: {
    show: (kind: PanelWindowKind) => ipcRenderer.invoke('panels:show', kind) as Promise<boolean>,
    toggle: (kind: PanelWindowKind) => ipcRenderer.invoke('panels:toggle', kind) as Promise<boolean>,
    isVisible: (kind: PanelWindowKind) => ipcRenderer.invoke('panels:is-visible', kind) as Promise<boolean>,
    update: (snapshot: PanelWindowSnapshot) => ipcRenderer.invoke('panels:update', snapshot) as Promise<void>,
    onUpdate: (callback: (snapshot: PanelWindowSnapshot) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, snapshot: PanelWindowSnapshot) => callback(snapshot)
      ipcRenderer.on('panels:update', listener)
      return () => ipcRenderer.removeListener('panels:update', listener)
    }
  }
}

contextBridge.exposeInMainWorld('qian', api)
