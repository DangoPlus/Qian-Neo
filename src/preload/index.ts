import { contextBridge, ipcRenderer } from 'electron'
import type {
  AudioTrack,
  ConversionFormat,
  ConversionResult,
  DesktopLyricPayload,
  LyricPayload,
  PanelWindowKind,
  PanelWindowSnapshot,
  PlayerCommand,
  PlayerCommandMessage,
  QianApi,
  QianAppState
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
    convertTrack: (track: AudioTrack, format: ConversionFormat) =>
      ipcRenderer.invoke('converter:convert-track', track, format) as Promise<ConversionResult>
  },
  settings: {
    load: () => ipcRenderer.invoke('settings:load') as Promise<QianAppState | null>,
    save: (state: QianAppState) => ipcRenderer.invoke('settings:save', state) as Promise<boolean>,
    reveal: () => ipcRenderer.invoke('settings:reveal') as Promise<void>
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize') as Promise<void>,
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize') as Promise<boolean>,
    close: () => ipcRenderer.invoke('window:close') as Promise<void>,
    toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggle-always-on-top') as Promise<boolean>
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
