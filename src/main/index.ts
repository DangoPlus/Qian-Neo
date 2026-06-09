import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  screen,
  shell,
  Tray,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions
} from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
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
  QianAppState
} from '../shared/types'

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.aac',
  '.m4a',
  '.wma',
  '.ape',
  '.mpc',
  '.ogg',
  '.oga',
  '.wav',
  '.flac',
  '.tta',
  '.aiff',
  '.aif',
  '.au',
  '.cue'
])

app.setName('Qian Neo')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'qian-media',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  },
  {
    scheme: 'qian-transcode',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let desktopLyricsWindow: BrowserWindow | null = null
const panelWindows = new Map<PanelWindowKind, BrowserWindow>()
let tray: Tray | null = null
let latestDesktopLyric: DesktopLyricPayload = {
  skin: 'myth-purple',
  title: 'Qian Neo',
  artist: '',
  line: 'Qian Neo',
  previousLine: '',
  nextLine: '',
  isPlaying: false
}
let latestPanelSnapshot: PanelWindowSnapshot = {
  skin: 'myth-purple',
  tracks: [],
  activeTrackId: null,
  activeLyricIndex: -1,
  lyrics: [],
  eqBands: [],
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  title: 'Qian Neo',
  artist: ''
}

type WindowRole = 'main' | 'desktop-lyrics' | `panel-${PanelWindowKind}`

type PersistedWindowBounds = {
  x: number
  y: number
  width: number
  height: number
  isMaximized?: boolean
}

type WindowLayout = Partial<Record<WindowRole, PersistedWindowBounds>>
  & {
    layoutVersion?: number
  }

const SNAP_DISTANCE = 14
const CLASSIC_WINDOW_GAP = 2
const CLASSIC_LAYOUT_VERSION = 5
const CLASSIC_MIN_SCALE_RATIO = 0.75
const CLASSIC_MAX_SCALE_RATIO = 1.65
const MAX_TRANSCODE_CACHE_BYTES = 2 * 1024 * 1024 * 1024
const MAIN_DRAG_SETTLE_MS = 220
const WINDOW_LAYOUT_PERSIST_DEBOUNCE_MS = 250
const DRAG_SESSION_DEBUG = process.env.DEBUG_DRAG_SESSION === '1'
const MAIN_WINDOW_CONFIG = {
  width: 365,
  height: 190,
  minWidth: 340,
  minHeight: 168
}
const PANEL_WINDOW_CONFIG: Record<
  PanelWindowKind,
  { title: string; width: number; height: number; minWidth: number; minHeight: number }
> = {
  playlist: {
    title: 'Qian Neo - 播放列表',
    width: 430,
    height: 520,
    minWidth: 390,
    minHeight: 330
  },
  lyrics: {
    title: 'Qian Neo - 歌词秀',
    width: 365,
    height: 230,
    minWidth: 340,
    minHeight: 180
  },
  equalizer: {
    title: 'Qian Neo - 均衡器',
    width: 365,
    height: 150,
    minWidth: 330,
    minHeight: 120
  }
}
const PANEL_WINDOW_KINDS: PanelWindowKind[] = ['playlist', 'lyrics', 'equalizer']
let windowLayoutCache: WindowLayout | null = null
const layoutSaveTimers = new Map<WindowRole, NodeJS.Timeout>()
const snappingWindows = new WeakSet<BrowserWindow>()
const skipSnapWindows = new WeakSet<BrowserWindow>()
const transcodeJobs = new Map<string, Promise<string>>()
type DragGroupSessionMode = 'native' | 'manual'

type DragGroupMember = {
  window: BrowserWindow
  deltaX: number
  deltaY: number
  lastX: number
  lastY: number
}

type DragGroupSession = {
  id: number
  active: boolean
  mode: DragGroupSessionMode
  mainStartX: number
  mainStartY: number
  expectedMainX: number
  expectedMainY: number
  members: DragGroupMember[]
  settleTimer: NodeJS.Timeout | null
  isSettling: boolean
  isCommitting: boolean
  settleCount: number
}

let dragGroupSession: DragGroupSession | null = null
let dragGroupSessionId = 0
let dragGroupNativeSupported: boolean | null = null
function isWindowInDragGroup(window: BrowserWindow): boolean {
  if (!dragGroupSession) {
    return false
  }

  if (mainWindow === window || dragGroupSession.isCommitting) {
    return true
  }

  return dragGroupSession.members.some((member) => member.window === window)
}

function debugDragSession(message: string, details: Record<string, unknown> = {}): void {
  if (!DRAG_SESSION_DEBUG) {
    return
  }

  console.debug(`[drag-session] ${message}`, details)
}

function detachDragGroupMembers(session: DragGroupSession): void {
  for (const member of session.members) {
    if (member.window.isDestroyed()) {
      skipSnapWindows.delete(member.window)
      continue
    }

    skipSnapWindows.delete(member.window)
    if (member.window.getParentWindow() === mainWindow) {
      try {
        member.window.setParentWindow(null)
      } catch {
        // Fallback on platforms where parent reset is not supported.
      }
    }
  }
}

function attachDragGroupMembers(session: DragGroupSession): boolean {
  if (dragGroupNativeSupported === false) {
    return false
  }

  let allAttached = true
  for (const member of session.members) {
    if (member.window.isDestroyed() || !member.window.isVisible()) {
      skipSnapWindows.delete(member.window)
      continue
    }

    skipSnapWindows.add(member.window)
    clearWindowPersistTimer(member.window)
    try {
      member.window.setParentWindow(mainWindow)
    } catch {
      allAttached = false
      skipSnapWindows.delete(member.window)
      dragGroupNativeSupported = false
      break
    }
  }

  if (!allAttached) {
    for (const member of session.members) {
      if (member.window.isDestroyed()) {
        continue
      }

      if (member.window.getParentWindow() === mainWindow) {
        try {
          member.window.setParentWindow(null)
        } catch {
          // Best effort.
        }
      }
    }
  }

  if (allAttached) {
    dragGroupNativeSupported = true
  }

  return allAttached
}

function clearDragGroupSession(): void {
  const session = dragGroupSession
  if (!session) {
    return
  }

  if (session.settleTimer) {
    clearTimeout(session.settleTimer)
  }

  if (session.active) {
    detachDragGroupMembers(session)
  }

  dragGroupSession = null
}

function persistDragSessionResult(session: DragGroupSession): void {
  for (const member of session.members) {
    if (member.window.isDestroyed() || !member.window.isVisible()) {
      continue
    }

    persistWindowLayout(member.window)
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    persistWindowLayout(mainWindow)
  }

  debugDragSession('session-end', {
    id: session.id,
    mode: session.mode,
    settleCount: session.settleCount,
    memberCount: session.members.length,
    startX: session.mainStartX,
    startY: session.mainStartY,
    endX: session.expectedMainX,
    endY: session.expectedMainY
  })
}

function getRoleConfig(role: WindowRole): { width: number; height: number; minWidth: number; minHeight: number } | null {
  switch (role) {
    case 'main':
      return {
        width: MAIN_WINDOW_CONFIG.width,
        height: MAIN_WINDOW_CONFIG.height,
        minWidth: MAIN_WINDOW_CONFIG.minWidth,
        minHeight: MAIN_WINDOW_CONFIG.minHeight
      }
    case 'panel-playlist':
      return {
        width: PANEL_WINDOW_CONFIG.playlist.width,
        height: PANEL_WINDOW_CONFIG.playlist.height,
        minWidth: PANEL_WINDOW_CONFIG.playlist.minWidth,
        minHeight: PANEL_WINDOW_CONFIG.playlist.minHeight
      }
    case 'panel-lyrics':
      return {
        width: PANEL_WINDOW_CONFIG.lyrics.width,
        height: PANEL_WINDOW_CONFIG.lyrics.height,
        minWidth: PANEL_WINDOW_CONFIG.lyrics.minWidth,
        minHeight: PANEL_WINDOW_CONFIG.lyrics.minHeight
      }
    case 'panel-equalizer':
      return {
        width: PANEL_WINDOW_CONFIG.equalizer.width,
        height: PANEL_WINDOW_CONFIG.equalizer.height,
        minWidth: PANEL_WINDOW_CONFIG.equalizer.minWidth,
        minHeight: PANEL_WINDOW_CONFIG.equalizer.minHeight
      }
    default:
      return null
  }
}

function decodeMediaPathFromUrl(url: string): string {
  const parsed = new URL(url)
  const token = parsed.hostname === 'local' ? parsed.pathname.slice(1) : parsed.hostname
  return Buffer.from(token, 'base64url').toString('utf8')
}

let ffmpegPathCache: string | null | undefined

function normalizeExecutablePath(candidate: string): string {
  return candidate.includes('app.asar') ? candidate.replace('app.asar', 'app.asar.unpacked') : candidate
}

async function canAccessExecutable(candidate: string): Promise<boolean> {
  try {
    await access(candidate)
    return true
  } catch {
    return false
  }
}

async function resolveFfmpegPath(): Promise<string | null> {
  if (ffmpegPathCache !== undefined) {
    return ffmpegPathCache
  }

  const candidates: string[] = []

  if (process.env.FFMPEG_BIN) {
    candidates.push(process.env.FFMPEG_BIN)
  }

  try {
    const imported = await import('ffmpeg-static')
    const staticPath = typeof imported.default === 'string' ? imported.default : ''
    if (staticPath) {
      candidates.push(normalizeExecutablePath(staticPath))
    }
  } catch {
    // Continue with system fallbacks.
  }

  candidates.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg')

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate) && (await canAccessExecutable(candidate))) {
      ffmpegPathCache = candidate
      return candidate
    }
  }

  ffmpegPathCache = 'ffmpeg'
  return ffmpegPathCache
}

function getTranscodeCacheDir(): string {
  return join(app.getPath('userData'), 'transcode-cache')
}

async function getTranscodeCachePath(filePath: string): Promise<string> {
  const sourceStat = await stat(filePath)
  const extension = extname(filePath).replace('.', '').toLowerCase() || 'audio'
  const hash = createHash('sha1')
    .update(`${filePath}:${sourceStat.size}:${sourceStat.mtimeMs}`)
    .digest('hex')
  return join(getTranscodeCacheDir(), `${hash}.${extension}.wav`)
}

async function cleanupTranscodeCache(): Promise<void> {
  try {
    const cacheDir = getTranscodeCacheDir()
    const entries = await readdir(cacheDir, { withFileTypes: true })
    const files: Array<{ path: string; size: number; mtimeMs: number; isTemp: boolean }> = []

    for (const entry of entries) {
      if (!entry.isFile()) continue
      const filePath = join(cacheDir, entry.name)
      const fileStat = await stat(filePath)
      files.push({
        path: filePath,
        size: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
        isTemp: entry.name.endsWith('.tmp')
      })
    }

    for (const file of files.filter((entry) => entry.isTemp)) {
      await rm(file.path, { force: true })
    }

    let totalBytes = files.filter((entry) => !entry.isTemp).reduce((sum, file) => sum + file.size, 0)
    const wavFiles = files.filter((entry) => !entry.isTemp).sort((a, b) => a.mtimeMs - b.mtimeMs)

    for (const file of wavFiles) {
      if (totalBytes <= MAX_TRANSCODE_CACHE_BYTES) break
      await rm(file.path, { force: true })
      totalBytes -= file.size
    }
  } catch {
    // Cache cleanup should never block playback.
  }
}

async function transcodeAudioToCache(filePath: string, outputPath: string): Promise<string> {
  const ffmpegPath = await resolveFfmpegPath()
  if (!ffmpegPath) {
    throw new Error('FFmpeg is not available')
  }

  await mkdir(getTranscodeCacheDir(), { recursive: true })
  const tempPath = `${outputPath}.${process.pid}.tmp`
  await rm(tempPath, { force: true })

  await new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn(ffmpegPath, [
      '-y',
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      filePath,
      '-map',
      '0:a:0',
      '-vn',
      '-f',
      'wav',
      '-codec:a',
      'pcm_s16le',
      tempPath
    ])

    const stderrChunks: Buffer[] = []
    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 16) {
        stderrChunks.push(chunk)
      }
    })

    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => {
      if (code === 0) {
        resolve()
        return
      }

      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
      reject(new Error(stderr || `FFmpeg exited with code ${code}`))
    })
  })

  const outputStat = await stat(tempPath)
  if (outputStat.size <= 44) {
    await rm(tempPath, { force: true })
    throw new Error('FFmpeg produced an empty WAV file')
  }

  await rename(tempPath, outputPath)
  void cleanupTranscodeCache()
  return outputPath
}

async function ensureTranscodedAudio(filePath: string): Promise<string> {
  await access(filePath)
  const cachePath = await getTranscodeCachePath(filePath)

  try {
    const cacheStat = await stat(cachePath)
    if (cacheStat.size > 44) {
      return cachePath
    }
  } catch {
    // Cache miss: transcode below.
  }

  const existingJob = transcodeJobs.get(cachePath)
  if (existingJob) {
    return existingJob
  }

  const job = transcodeAudioToCache(filePath, cachePath).finally(() => {
    transcodeJobs.delete(cachePath)
  })
  transcodeJobs.set(cachePath, job)
  return job
}

async function createTranscodedAudioResponse(request: Request): Promise<Response> {
  const filePath = decodeMediaPathFromUrl(request.url)

  try {
    const cachePath = await ensureTranscodedAudio(filePath)
    return net.fetch(pathToFileURL(cachePath).toString())
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Transcode failed'
    return new Response(message, { status: 500 })
  }
}

function sanitizeFileName(value: string): string {
  return value.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Qian Neo Track'
}

function getConversionPreset(format: ConversionFormat): {
  extension: string
  filterName: string
  ffmpegArgs: string[]
} {
  switch (format) {
    case 'mp3':
      return {
        extension: 'mp3',
        filterName: 'MP3 Audio',
        ffmpegArgs: ['-codec:a', 'libmp3lame', '-b:a', '320k']
      }
    case 'flac':
      return {
        extension: 'flac',
        filterName: 'FLAC Audio',
        ffmpegArgs: ['-codec:a', 'flac', '-compression_level', '8']
      }
    case 'm4a':
      return {
        extension: 'm4a',
        filterName: 'M4A AAC Audio',
        ffmpegArgs: ['-codec:a', 'aac', '-b:a', '256k']
      }
    case 'wav':
    default:
      return {
        extension: 'wav',
        filterName: 'WAV Audio',
        ffmpegArgs: ['-codec:a', 'pcm_s16le']
      }
  }
}

function getTrackPlaybackPath(track: AudioTrack): string {
  return track.playbackPath || track.path.split('#', 1)[0]
}

async function convertTrackWithFfmpeg(track: AudioTrack, format: ConversionFormat, outputPath: string): Promise<void> {
  const inputPath = getTrackPlaybackPath(track)
  await access(inputPath)

  const ffmpegPath = await resolveFfmpegPath()
  if (!ffmpegPath) {
    throw new Error('FFmpeg is not available')
  }

  const preset = getConversionPreset(format)
  const args = ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error']
  if (track.cueStart && track.cueStart > 0) {
    args.push('-ss', String(track.cueStart))
  }
  args.push('-i', inputPath, '-map', '0:a:0', '-vn')
  if (track.duration && track.duration > 0) {
    args.push('-t', String(track.duration))
  }
  args.push(...preset.ffmpegArgs, outputPath)

  await new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn(ffmpegPath, args)
    const stderrChunks: Buffer[] = []

    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 16) {
        stderrChunks.push(chunk)
      }
    })

    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => {
      if (code === 0) {
        resolve()
        return
      }

      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
      reject(new Error(stderr || `FFmpeg exited with code ${code}`))
    })
  })
}

function isAudioPath(filePath: string): boolean {
  return AUDIO_EXTENSIONS.has(extname(filePath).toLowerCase())
}

function makeTrackId(filePath: string, mtime: number): string {
  return createHash('sha1').update(`${filePath}:${mtime}`).digest('hex')
}

async function buildSingleAudioTrack(filePath: string): Promise<AudioTrack | null> {
  if (!isAudioPath(filePath)) {
    return null
  }

  const fileStat = await stat(filePath)
  if (!fileStat.isFile()) {
    return null
  }

  const ext = extname(filePath).toLowerCase()
  const fallbackName = basename(filePath, ext)
  let title = fallbackName
  let artist = 'Unknown Artist'
  let album = ''
  let duration = 0
  let coverDataUrl: string | undefined

  try {
    const { parseFile, selectCover } = await import('music-metadata')
    const metadata = await parseFile(filePath, { duration: true })
    title = metadata.common.title?.trim() || fallbackName
    artist = metadata.common.artist?.trim() || metadata.common.albumartist?.trim() || artist
    album = metadata.common.album?.trim() || ''
    duration = metadata.format.duration || 0

    const cover = selectCover(metadata.common.picture)
    if (cover) {
      coverDataUrl = `data:${cover.format};base64,${Buffer.from(cover.data).toString('base64')}`
    }
  } catch {
    duration = 0
  }

  return {
    id: makeTrackId(filePath, fileStat.mtimeMs),
    path: filePath,
    fileName: basename(filePath),
    title,
    artist,
    album,
    duration,
    ext: ext.replace('.', '').toUpperCase(),
    size: fileStat.size,
    mtime: fileStat.mtimeMs,
    coverDataUrl
  }
}

function parseCueTime(value: string): number {
  const [minutesText, secondsText, framesText] = value.split(':')
  const minutes = Number(minutesText)
  const seconds = Number(secondsText)
  const frames = Number(framesText || '0')
  if (![minutes, seconds, frames].every(Number.isFinite)) {
    return 0
  }
  return minutes * 60 + seconds + frames / 75
}

function parseCueQuotedValue(line: string): string {
  const quoted = line.match(/"([^"]+)"/)
  if (quoted) {
    return quoted[1]
  }
  return line.replace(/^[A-Z]+\s+/i, '').trim()
}

async function resolveCueAudioPath(cuePath: string, value: string): Promise<string | null> {
  const candidate = /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') ? value : join(dirname(cuePath), value)
  try {
    await access(candidate)
    return candidate
  } catch {
    const base = basename(value, extname(value))
    for (const extension of AUDIO_EXTENSIONS) {
      if (extension === '.cue') continue
      const fallback = join(dirname(cuePath), `${base}${extension}`)
      try {
        await access(fallback)
        return fallback
      } catch {
        // Try the next common audio extension.
      }
    }
  }
  return null
}

async function buildCueTracks(cuePath: string): Promise<AudioTrack[]> {
  const cueStat = await stat(cuePath)
  const raw = await readFile(cuePath, 'utf8')
  const cueTitleFallback = basename(cuePath, extname(cuePath))
  const cueTracks: Array<{
    number: number
    title: string
    performer: string
    fileValue: string
    start: number
  }> = []
  let currentFile = ''
  let albumTitle = cueTitleFallback
  let albumPerformer = 'Unknown Artist'
  let currentTrack: (typeof cueTracks)[number] | null = null

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    const command = line.split(/\s+/, 1)[0]?.toUpperCase()
    if (command === 'FILE') {
      currentFile = parseCueQuotedValue(line)
      continue
    }

    const trackMatch = line.match(/^TRACK\s+(\d+)\s+AUDIO/i)
    if (trackMatch) {
      currentTrack = {
        number: Number(trackMatch[1]),
        title: '',
        performer: '',
        fileValue: currentFile,
        start: 0
      }
      cueTracks.push(currentTrack)
      continue
    }

    if (command === 'TITLE') {
      const title = parseCueQuotedValue(line)
      if (currentTrack) {
        currentTrack.title = title
      } else {
        albumTitle = title
      }
      continue
    }

    if (command === 'PERFORMER') {
      const performer = parseCueQuotedValue(line)
      if (currentTrack) {
        currentTrack.performer = performer
      } else {
        albumPerformer = performer
      }
      continue
    }

    const indexMatch = line.match(/^INDEX\s+01\s+(\d{1,3}:\d{2}:\d{2})/i)
    if (indexMatch && currentTrack) {
      currentTrack.start = parseCueTime(indexMatch[1])
    }
  }

  const audioPathCache = new Map<string, string | null>()
  const baseTracks = new Map<string, AudioTrack>()
  const results: AudioTrack[] = []

  for (const cueTrack of cueTracks) {
    if (!cueTrack.fileValue) continue

    if (!audioPathCache.has(cueTrack.fileValue)) {
      audioPathCache.set(cueTrack.fileValue, await resolveCueAudioPath(cuePath, cueTrack.fileValue))
    }

    const playbackPath = audioPathCache.get(cueTrack.fileValue)
    if (!playbackPath) continue

    if (!baseTracks.has(playbackPath)) {
      const baseTrack = await buildSingleAudioTrack(playbackPath)
      if (baseTrack) {
        baseTracks.set(playbackPath, baseTrack)
      }
    }

    const baseTrack = baseTracks.get(playbackPath)
    if (!baseTrack) continue

    const nextTrack = cueTracks.find(
      (candidate) => candidate.fileValue === cueTrack.fileValue && candidate.start > cueTrack.start
    )
    const cueEnd = nextTrack?.start || baseTrack.duration || undefined
    const duration = cueEnd && cueEnd > cueTrack.start ? cueEnd - cueTrack.start : 0
    const trackNumber = String(cueTrack.number).padStart(2, '0')

    results.push({
      ...baseTrack,
      id: makeTrackId(`${cuePath}#${cueTrack.number}`, cueStat.mtimeMs),
      path: `${cuePath}#track=${cueTrack.number}`,
      playbackPath,
      fileName: `${basename(cuePath)} #${trackNumber}`,
      title: cueTrack.title || `${albumTitle} #${trackNumber}`,
      artist: cueTrack.performer || albumPerformer || baseTrack.artist,
      album: albumTitle || baseTrack.album,
      duration,
      ext: 'CUE',
      size: cueStat.size,
      mtime: cueStat.mtimeMs,
      cueSheetPath: cuePath,
      cueTrackNumber: cueTrack.number,
      cueStart: cueTrack.start,
      cueEnd
    })
  }

  return results
}

async function buildTracks(filePath: string): Promise<AudioTrack[]> {
  if (extname(filePath).toLowerCase() === '.cue') {
    return buildCueTracks(filePath)
  }

  const track = await buildSingleAudioTrack(filePath)
  return track ? [track] : []
}

async function inspectPaths(paths: string[]): Promise<AudioTrack[]> {
  const tracks: AudioTrack[] = []
  const uniquePaths = Array.from(new Set(paths))

  for (const filePath of uniquePaths) {
    try {
      tracks.push(...(await buildTracks(filePath)))
    } catch {
      // Ignore unreadable files so one bad item does not block a whole import.
    }
  }

  return tracks.sort((a, b) => a.fileName.localeCompare(b.fileName, 'zh-Hans-CN'))
}

async function scanDirectory(root: string): Promise<string[]> {
  const results: string[] = []
  const pending = [root]

  while (pending.length > 0) {
    const current = pending.pop()
    if (!current) continue

    const entries = await readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const entryPath = join(current, entry.name)
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
          pending.push(entryPath)
        }
        continue
      }

      if (entry.isFile() && isAudioPath(entryPath)) {
        results.push(entryPath)
      }
    }
  }

  return results
}

function createTrayImage() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="7" fill="#1a1920"/>
      <circle cx="16" cy="16" r="9" fill="#a985ff"/>
      <circle cx="16" cy="16" r="3" fill="#42e5d3"/>
      <path d="M20 7v12.5a4.5 4.5 0 1 1-2-3.73V7h2z" fill="#fff"/>
    </svg>
  `
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
}

function getStatePath(): string {
  return join(app.getPath('userData'), 'qian-neo-state.json')
}

function getLegacyStatePath(): string {
  return join(app.getPath('appData'), 'qian-neo', 'qian-neo-state.json')
}

function getWindowLayoutPath(): string {
  return join(app.getPath('userData'), 'qian-neo-window-layout.json')
}

function isValidBounds(value: unknown): value is PersistedWindowBounds {
  if (!value || typeof value !== 'object') {
    return false
  }

  const bounds = value as PersistedWindowBounds
  return (
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width >= 80 &&
    bounds.height >= 60
  )
}

function loadWindowLayout(): WindowLayout {
  if (windowLayoutCache) {
    return windowLayoutCache
  }

  try {
    const raw = readFileSync(getWindowLayoutPath(), 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (parsed.layoutVersion !== CLASSIC_LAYOUT_VERSION) {
      windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
      return windowLayoutCache
    }

    const layout: WindowLayout = { layoutVersion: CLASSIC_LAYOUT_VERSION }

    for (const [role, bounds] of Object.entries(parsed)) {
      if (role === 'layoutVersion') continue
      if (isValidBounds(bounds)) {
        layout[role as WindowRole] = bounds
      }
    }

    const requiredRoles: WindowRole[] = ['main', 'panel-playlist', 'panel-lyrics', 'panel-equalizer']
    const hasRequiredRoles = requiredRoles.every((role) => isValidBounds(layout[role]))
    if (!hasRequiredRoles) {
      windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
      return windowLayoutCache
    }

    for (const role of requiredRoles) {
      const bounds = layout[role]
      const config = getRoleConfig(role)
      if (!bounds || !config) {
        windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
        return windowLayoutCache
      }

      const widthRatio = bounds.width / config.width
      const heightRatio = bounds.height / config.height
      if (
        widthRatio > CLASSIC_MAX_SCALE_RATIO ||
        widthRatio < CLASSIC_MIN_SCALE_RATIO ||
        heightRatio > CLASSIC_MAX_SCALE_RATIO ||
        heightRatio < CLASSIC_MIN_SCALE_RATIO
      ) {
        windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
        return windowLayoutCache
      }
    }

    windowLayoutCache = layout
    return layout
  } catch {
    windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
    return windowLayoutCache
  }
}

function saveWindowLayout(): void {
  if (!windowLayoutCache) {
    return
  }

  windowLayoutCache.layoutVersion = CLASSIC_LAYOUT_VERSION
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(getWindowLayoutPath(), JSON.stringify(windowLayoutCache, null, 2), 'utf8')
}

function getWindowLayoutRole(window: BrowserWindow): WindowRole | null {
  if (mainWindow === window) {
    return 'main'
  }

  if (desktopLyricsWindow === window) {
    return 'desktop-lyrics'
  }

  for (const [kind, panelWindow] of panelWindows.entries()) {
    if (panelWindow === window) {
      return `panel-${kind}`
    }
  }

  return null
}

function persistWindowLayout(window: BrowserWindow): void {
  const role = getWindowLayoutRole(window)
  if (!role || window.isDestroyed()) {
    return
  }

  const layout = loadWindowLayout()
  const bounds = window.getBounds()
  layout[role] = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized: window.isMaximized()
  }

  saveWindowLayout()
}

function clearWindowPersistTimer(window: BrowserWindow): void {
  const role = getWindowLayoutRole(window)
  if (!role) {
    return
  }

  const existingTimer = layoutSaveTimers.get(role)
  if (existingTimer) {
    clearTimeout(existingTimer)
    layoutSaveTimers.delete(role)
  }
}

function isBoundsVisible(bounds: PersistedWindowBounds): boolean {
  const minimumVisibleArea = 80 * 60

  return screen.getAllDisplays().some((display) => {
    const workArea = display.workArea
    const left = Math.max(bounds.x, workArea.x)
    const right = Math.min(bounds.x + bounds.width, workArea.x + workArea.width)
    const top = Math.max(bounds.y, workArea.y)
    const bottom = Math.min(bounds.y + bounds.height, workArea.y + workArea.height)
    return Math.max(0, right - left) * Math.max(0, bottom - top) >= minimumVisibleArea
  })
}

function clampWindowBounds(
  role: WindowRole,
  bounds: PersistedWindowBounds,
  workArea: Electron.Rectangle
): PersistedWindowBounds {
  const config = getRoleConfig(role)

  const minWidth = config?.minWidth || 280
  const minHeight = config?.minHeight || 180
  const maxWidth = Math.min(config ? config.width * 2 : 900, workArea.width - 12)
  const maxHeight = Math.min(config ? config.height * 2 : 600, workArea.height - 12)
  const clamped = {
    ...bounds,
    width: Math.min(Math.max(bounds.width, minWidth), Math.max(minWidth, maxWidth)),
    height: Math.min(Math.max(bounds.height, minHeight), Math.max(minHeight, maxHeight))
  }

  const maxX = workArea.x + workArea.width - clamped.width - 4
  const maxY = workArea.y + workArea.height - clamped.height - 4

  return {
    ...clamped,
    x: Math.min(Math.max(clamped.x, workArea.x + 4), maxX),
    y: Math.min(Math.max(clamped.y, workArea.y + 4), maxY)
  }
}

function normalizeSavedBounds(role: WindowRole, bounds: PersistedWindowBounds | undefined): Pick<
  BrowserWindowConstructorOptions,
  'x' | 'y' | 'width' | 'height'
> {
  if (!bounds) {
    return {}
  }

  const defaultBounds = getClassicDefaultWindowOptions(role)
  const workArea = screen.getPrimaryDisplay().workArea
  const clamped = clampWindowBounds(role, bounds, workArea)
  const config = getRoleConfig(role)
  const widthRatio = bounds.width / (config?.width ?? clamped.width)
  const heightRatio = bounds.height / (config?.height ?? clamped.height)
  const outOfScale = (widthRatio > 1.8 || widthRatio < 0.65 || heightRatio > 1.8 || heightRatio < 0.65)
  const movedOutsideVisible = !isBoundsVisible(clamped)
  const needsReset = defaultBounds.width && defaultBounds.height && (outOfScale || movedOutsideVisible)

  if (needsReset) {
    return {
      x: Math.round(defaultBounds.x ?? workArea.x + 12),
      y: Math.round(defaultBounds.y ?? workArea.y + 12),
      width: defaultBounds.width,
      height: defaultBounds.height
    }
  }

  return {
    x: Math.round(clamped.x),
    y: Math.round(clamped.y),
    width: Math.round(clamped.width),
    height: Math.round(clamped.height)
  }
}

function getSavedWindowOptions(role: WindowRole): Pick<BrowserWindowConstructorOptions, 'x' | 'y' | 'width' | 'height'> {
  const bounds = loadWindowLayout()[role]
  if (!bounds || !isBoundsVisible(bounds)) {
    return {}
  }
  return normalizeSavedBounds(role, bounds)
}

function isPanelWindowKind(value: unknown): value is PanelWindowKind {
  return value === 'playlist' || value === 'lyrics' || value === 'equalizer'
}

function getClassicDefaultWindowOptions(
  role: WindowRole
): Pick<BrowserWindowConstructorOptions, 'x' | 'y' | 'width' | 'height'> {
  const workArea = screen.getPrimaryDisplay().workArea
  const totalWidth = MAIN_WINDOW_CONFIG.width + CLASSIC_WINDOW_GAP + PANEL_WINDOW_CONFIG.playlist.width
  const totalHeight =
    MAIN_WINDOW_CONFIG.height +
    CLASSIC_WINDOW_GAP +
    PANEL_WINDOW_CONFIG.lyrics.height +
    CLASSIC_WINDOW_GAP +
    PANEL_WINDOW_CONFIG.equalizer.height
  const originX = Math.max(workArea.x + 16, Math.min(workArea.x + 48, workArea.x + workArea.width - totalWidth - 16))
  const originY = Math.max(workArea.y + 16, Math.min(workArea.y + 48, workArea.y + workArea.height - totalHeight - 16))
  const playlistX = originX + MAIN_WINDOW_CONFIG.width + CLASSIC_WINDOW_GAP
  const lyricsY = originY + MAIN_WINDOW_CONFIG.height + CLASSIC_WINDOW_GAP
  const equalizerY = lyricsY + PANEL_WINDOW_CONFIG.lyrics.height + CLASSIC_WINDOW_GAP

  switch (role) {
    case 'main':
      return { x: originX, y: originY, width: MAIN_WINDOW_CONFIG.width, height: MAIN_WINDOW_CONFIG.height }
    case 'panel-playlist':
      return {
        x: playlistX,
        y: originY,
        width: PANEL_WINDOW_CONFIG.playlist.width,
        height: PANEL_WINDOW_CONFIG.playlist.height
      }
    case 'panel-lyrics':
      return {
        x: originX,
        y: lyricsY,
        width: PANEL_WINDOW_CONFIG.lyrics.width,
        height: PANEL_WINDOW_CONFIG.lyrics.height
      }
    case 'panel-equalizer':
      return {
        x: originX,
        y: equalizerY,
        width: PANEL_WINDOW_CONFIG.equalizer.width,
        height: PANEL_WINDOW_CONFIG.equalizer.height
      }
    case 'desktop-lyrics':
    default:
      return {}
  }
}

function getInitialWindowOptions(
  role: WindowRole
): Pick<BrowserWindowConstructorOptions, 'x' | 'y' | 'width' | 'height'> {
  const savedOptions = getSavedWindowOptions(role)
  return savedOptions.width && savedOptions.height ? savedOptions : getClassicDefaultWindowOptions(role)
}

function registerWindowLayout(window: BrowserWindow, role: WindowRole): void {
  const persist = () => {
    const bounds = window.getBounds()
    const layout = loadWindowLayout()
    layout[role] = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      isMaximized: window.isMaximized()
    }
    saveWindowLayout()
  }

  const schedulePersist = () => {
    const existingTimer = layoutSaveTimers.get(role)
    if (existingTimer) {
      clearTimeout(existingTimer)
    }
    layoutSaveTimers.set(role, setTimeout(persist, WINDOW_LAYOUT_PERSIST_DEBOUNCE_MS))
  }

  const snapAndPersist = () => {
    if (dragGroupSession?.isCommitting || isWindowInDragGroup(window)) {
      return
    }

    snapWindow(window)
    schedulePersist()
  }

  window.on('move', snapAndPersist)
  window.on('resize', schedulePersist)
  window.on('maximize', schedulePersist)
  window.on('unmaximize', schedulePersist)
  window.on('close', persist)

  const savedBounds = loadWindowLayout()[role]
  if (savedBounds?.isMaximized) {
    window.once('ready-to-show', () => window.maximize())
  }
}

function beginMainWindowDragSession(newBounds?: { x: number; y: number }): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    clearDragGroupSession()
    return
  }

  if (dragGroupSession) {
    if (dragGroupSession.isCommitting) {
      return
    }

    const baseline = getMainWindowBounds(mainWindow)
    const expectedMain = newBounds || baseline
    if (expectedMain) {
      setDragGroupExpectedMain(expectedMain)
    }
    dragGroupSession.settleCount += 1
    return
  }

  const mainBounds = getMainWindowBounds(mainWindow)
  if (!mainBounds) {
    return
  }

  clearWindowPersistTimer(mainWindow)

  const expectedMain = newBounds || mainBounds
  const currentMembers = getAttachedPanelsToWindow(mainWindow)
  const nextSession: DragGroupSession = {
    id: ++dragGroupSessionId,
    active: currentMembers.length > 0,
    mode: currentMembers.length > 0 ? 'native' : 'manual',
    mainStartX: Math.round(mainBounds.x),
    mainStartY: Math.round(mainBounds.y),
    expectedMainX: Math.round(expectedMain.x),
    expectedMainY: Math.round(expectedMain.y),
    members: currentMembers,
    settleTimer: null,
    isSettling: false,
    isCommitting: false,
    settleCount: 1
  }

  dragGroupSession = nextSession
  if (currentMembers.length === 0) {
    return
  }

  const attached = attachDragGroupMembers(nextSession)
  if (!attached) {
    nextSession.mode = 'manual'
    debugDragSession('native-attach-failed', { sessionId: nextSession.id })
  }

  debugDragSession('drag-session-start', {
    id: nextSession.id,
    mode: nextSession.mode,
    mainStartX: nextSession.mainStartX,
    mainStartY: nextSession.mainStartY,
    expectedMainX: nextSession.expectedMainX,
    expectedMainY: nextSession.expectedMainY,
    memberCount: nextSession.members.length
  })
}

function beginMainWindowDragSessionTick(): void {
  if (!dragGroupSession || dragGroupSession.isCommitting || dragGroupSession.mode !== 'manual') {
    return
  }

  if (dragGroupSession.isSettling) {
    return
  }

  dragGroupSession.isSettling = true

  setImmediate(() => {
    const session = dragGroupSession
    if (!session || session.isCommitting) {
      if (session) {
        session.isSettling = false
      }
      return
    }

    session.isSettling = false

    if (!mainWindow || mainWindow.isDestroyed()) {
      clearDragGroupSession()
      return
    }

    session.members = session.members.filter((member) => {
      if (member.window.isDestroyed() || !member.window.isVisible()) {
        skipSnapWindows.delete(member.window)
        return false
      }

      const nextX = Math.round(session.expectedMainX + member.deltaX)
      const nextY = Math.round(session.expectedMainY + member.deltaY)
      if (member.lastX !== nextX || member.lastY !== nextY) {
        member.window.setPosition(nextX, nextY, false)
        member.lastX = nextX
        member.lastY = nextY
      }

      return true
    })

    if (session.members.length === 0) {
      clearDragGroupSession()
      return
    }
  })
}

function scheduleMainWindowDragSettle(): void {
  const session = dragGroupSession
  if (!session) {
    return
  }

  if (session.settleTimer) {
    clearTimeout(session.settleTimer)
  }

  session.settleTimer = setTimeout(() => {
    session.isSettling = true
    finalizeMainWindowDragSession(session.id)
  }, MAIN_DRAG_SETTLE_MS)
}

function finalizeMainWindowDragSession(sessionId: number): void {
  const session = dragGroupSession
  if (!session || session.id !== sessionId) {
    return
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    clearDragGroupSession()
    return
  }

  session.isCommitting = true
  if (!mainWindow.isMaximized()) {
    snapWindow(mainWindow, true)
  }
  const snappedMain = mainWindow.getBounds()
  session.expectedMainX = snappedMain.x
  session.expectedMainY = snappedMain.y

  detachDragGroupMembers(session)

  session.members = session.members.filter((member) => {
    if (member.window.isDestroyed() || !member.window.isVisible()) {
      skipSnapWindows.delete(member.window)
      return false
    }

    const nextX = Math.round(session.expectedMainX + member.deltaX)
    const nextY = Math.round(session.expectedMainY + member.deltaY)
    if (member.lastX !== nextX || member.lastY !== nextY) {
      member.window.setPosition(nextX, nextY, false)
    }

    const memberBounds = member.window.getBounds()
    const actualX = memberBounds.x
    const actualY = memberBounds.y

    if (Math.abs((actualX - nextX)) > 1 || Math.abs((actualY - nextY)) > 1) {
      debugDragSession('session-member-drift', {
        sessionId: session.id,
        mode: session.mode,
        window: member.window.getTitle(),
        expectedX: nextX,
        expectedY: nextY,
        actualX,
        actualY
      })
    }

    member.lastX = actualX
    member.lastY = actualY

    return true
  })

  const deltaX = snappedMain.x - session.mainStartX
  const deltaY = snappedMain.y - session.mainStartY
  debugDragSession('drag-session-end', {
    id: session.id,
    mode: session.mode,
    memberCount: session.members.length,
    settleCount: session.settleCount,
    deltaX,
    deltaY,
    endX: snappedMain.x,
    endY: snappedMain.y
  })

  persistDragSessionResult(session)
  clearDragGroupSession()
}

function registerMainWindowPanelDrag(window: BrowserWindow): void {
  window.prependListener('will-move', (_event, newBounds) => {
    const normalized = { x: Math.round(newBounds.x), y: Math.round(newBounds.y) }
    beginMainWindowDragSession(normalized)
    if (!dragGroupSession || dragGroupSession.isCommitting || !mainWindow) {
      return
    }

    setDragGroupExpectedMain(normalized)
    if (dragGroupSession.mode === 'manual') {
      beginMainWindowDragSessionTick()
    }

    scheduleMainWindowDragSettle()
  })

  window.prependListener('move', () => {
    beginMainWindowDragSession()
    if (!dragGroupSession || dragGroupSession.isCommitting || !mainWindow) {
      return
    }

    const mainBounds = getMainWindowBounds(mainWindow)
    if (!mainBounds) {
      return
    }

    setDragGroupExpectedMain(mainBounds)
    if (dragGroupSession.mode === 'manual') {
      beginMainWindowDragSessionTick()
    }

    scheduleMainWindowDragSettle()
  })
  window.on('close', clearDragGroupSession)
}

function getMainWindowBounds(window: BrowserWindow | null): { x: number; y: number } | null {
  if (!window || window.isDestroyed()) {
    return null
  }

  const bounds = window.getBounds()
  return { x: bounds.x, y: bounds.y }
}

function setDragGroupExpectedMain(bounds: { x: number; y: number }): void {
  if (!dragGroupSession || dragGroupSession.isCommitting) {
    return
  }

  dragGroupSession.expectedMainX = Math.round(bounds.x)
  dragGroupSession.expectedMainY = Math.round(bounds.y)
}

function getAllWindowCandidatesForMainAttachment(): BrowserWindow[] {
  const candidates = [...panelWindows.values()].filter((window) => window.isVisible())

  if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
    if (desktopLyricsWindow.isVisible()) {
      candidates.push(desktopLyricsWindow)
    }
  }

  return candidates
}

function isSnappedToWindow(a: BrowserWindow, b: BrowserWindow): boolean {
  const aBounds = a.getBounds()
  const bBounds = b.getBounds()

  const verticalOverlap = windowsOverlapOnAxis(aBounds.y, aBounds.height, bBounds.y, bBounds.height)
  const horizontalOverlap = windowsOverlapOnAxis(aBounds.x, aBounds.width, bBounds.x, bBounds.width)

  return (
    (verticalOverlap && Math.abs(aBounds.x - (bBounds.x + bBounds.width)) <= SNAP_DISTANCE) ||
    (verticalOverlap && Math.abs(aBounds.x + aBounds.width - bBounds.x) <= SNAP_DISTANCE) ||
    (horizontalOverlap && Math.abs(aBounds.y - (bBounds.y + bBounds.height)) <= SNAP_DISTANCE) ||
    (horizontalOverlap && Math.abs(aBounds.y + aBounds.height - bBounds.y) <= SNAP_DISTANCE)
  )
}

function getAttachedPanelsToWindow(
  anchorWindow: BrowserWindow
): DragGroupMember[] {
  if (!anchorWindow.isVisible()) {
    return []
  }

  const anchorBounds = anchorWindow.getBounds()
  const candidates = getAllWindowCandidatesForMainAttachment()
  if (candidates.length === 0) {
    return []
  }

  const queue: BrowserWindow[] = [anchorWindow]
  const visited = new Set<BrowserWindow>([anchorWindow])

  while (queue.length > 0) {
    const current = queue.pop() as BrowserWindow
    for (const candidate of candidates) {
      if (visited.has(candidate) || !candidate.isVisible()) {
        continue
      }

      if (!isSnappedToWindow(candidate, current)) {
        continue
      }

      visited.add(candidate)
      queue.push(candidate)
    }
  }

  visited.delete(anchorWindow)

  return [...visited].map((window) => {
    const bounds = window.getBounds()
    return {
      window,
      deltaX: bounds.x - anchorBounds.x,
      deltaY: bounds.y - anchorBounds.y,
      lastX: bounds.x,
      lastY: bounds.y
    }
  })
}

function windowsOverlapOnAxis(aStart: number, aSize: number, bStart: number, bSize: number): boolean {
  return aStart < bStart + bSize && bStart < aStart + aSize
}

function getManagedWindows(exceptWindow: BrowserWindow): BrowserWindow[] {
  const windows = [mainWindow, desktopLyricsWindow, ...panelWindows.values()].filter(
    (window): window is BrowserWindow => Boolean(window && !window.isDestroyed() && window !== exceptWindow)
  )
  return windows
}

function snapWindow(window: BrowserWindow, force = false): void {
  if (snappingWindows.has(window) || (!force && skipSnapWindows.has(window)) || window.isMaximized()) {
    return
  }

  const originalBounds = window.getBounds()
  let nextX = originalBounds.x
  let nextY = originalBounds.y

  const display = screen.getDisplayMatching(originalBounds)
  const workArea = display.workArea
  const screenTargets = [
    { edge: 'left', value: workArea.x },
    { edge: 'right', value: workArea.x + workArea.width },
    { edge: 'top', value: workArea.y },
    { edge: 'bottom', value: workArea.y + workArea.height }
  ]

  for (const target of screenTargets) {
    if (target.edge === 'left' && Math.abs(originalBounds.x - target.value) <= SNAP_DISTANCE) {
      nextX = target.value
    }
    if (target.edge === 'right' && Math.abs(originalBounds.x + originalBounds.width - target.value) <= SNAP_DISTANCE) {
      nextX = target.value - originalBounds.width
    }
    if (target.edge === 'top' && Math.abs(originalBounds.y - target.value) <= SNAP_DISTANCE) {
      nextY = target.value
    }
    if (target.edge === 'bottom' && Math.abs(originalBounds.y + originalBounds.height - target.value) <= SNAP_DISTANCE) {
      nextY = target.value - originalBounds.height
    }
  }

  for (const otherWindow of getManagedWindows(window)) {
    const otherBounds = otherWindow.getBounds()
    const verticalOverlap = windowsOverlapOnAxis(
      originalBounds.y,
      originalBounds.height,
      otherBounds.y,
      otherBounds.height
    )
    const horizontalOverlap = windowsOverlapOnAxis(
      originalBounds.x,
      originalBounds.width,
      otherBounds.x,
      otherBounds.width
    )

    if (verticalOverlap && Math.abs(originalBounds.x - (otherBounds.x + otherBounds.width)) <= SNAP_DISTANCE) {
      nextX = otherBounds.x + otherBounds.width
    }
    if (verticalOverlap && Math.abs(originalBounds.x + originalBounds.width - otherBounds.x) <= SNAP_DISTANCE) {
      nextX = otherBounds.x - originalBounds.width
    }
    if (horizontalOverlap && Math.abs(originalBounds.y - (otherBounds.y + otherBounds.height)) <= SNAP_DISTANCE) {
      nextY = otherBounds.y + otherBounds.height
    }
    if (horizontalOverlap && Math.abs(originalBounds.y + originalBounds.height - otherBounds.y) <= SNAP_DISTANCE) {
      nextY = otherBounds.y - originalBounds.height
    }
  }

  if (nextX !== originalBounds.x || nextY !== originalBounds.y) {
    snappingWindows.add(window)
    window.setBounds({ ...originalBounds, x: nextX, y: nextY }, false)
    setTimeout(() => snappingWindows.delete(window), 0)
  }
}

function isPersistedState(value: unknown): value is QianAppState {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as QianAppState
  return (
    Array.isArray(candidate.tracks) &&
    (typeof candidate.activeTrackId === 'string' || candidate.activeTrackId === null) &&
    typeof candidate.skin === 'string' &&
    typeof candidate.volume === 'number' &&
    typeof candidate.balance === 'number' &&
    typeof candidate.mode === 'string' &&
    Array.isArray(candidate.eqBands) &&
    typeof candidate.lyricOffset === 'number' &&
    typeof candidate.showMini === 'boolean' &&
    typeof candidate.lastPosition === 'number'
  )
}

async function loadPersistedState(): Promise<QianAppState | null> {
  for (const statePath of [getStatePath(), getLegacyStatePath()]) {
    try {
      const raw = await readFile(statePath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      return isPersistedState(parsed) ? parsed : null
    } catch {
      // Try the next known persistence path.
    }
  }

  return null
}

async function savePersistedState(state: QianAppState): Promise<boolean> {
  if (!isPersistedState(state)) {
    return false
  }

  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(getStatePath(), JSON.stringify(state, null, 2), 'utf8')
  return true
}

function sendPlayerCommand(commandOrMessage: PlayerCommand | PlayerCommandMessage, trackId?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
  }
  const message: PlayerCommandMessage =
    typeof commandOrMessage === 'string'
      ? trackId
        ? { command: commandOrMessage, trackId }
        : { command: commandOrMessage }
      : commandOrMessage
  mainWindow?.webContents.send('player:command', message)
}

function broadcastPanelSnapshot(): void {
  for (const window of panelWindows.values()) {
    if (!window.isDestroyed()) {
      window.webContents.send('panels:update', latestPanelSnapshot)
    }
  }
}

function createApplicationMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [{ role: 'about' as const }, { type: 'separator' as const }, { role: 'quit' as const }]
          }
        ]
      : []),
    {
      label: '文件',
      submenu: [
        { label: '打开文件...', accelerator: 'CommandOrControl+O', click: () => sendPlayerCommand('open-files') },
        {
          label: '打开文件夹...',
          accelerator: 'CommandOrControl+Shift+O',
          click: () => sendPlayerCommand('open-folder')
        },
        { type: 'separator' },
        { label: '导入播放列表...', click: () => sendPlayerCommand('import-playlist') },
        { label: '导出播放列表...', click: () => sendPlayerCommand('export-playlist') },
        { label: '打开配置目录', click: () => shell.showItemInFolder(getStatePath()) },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: '播放',
      submenu: [
        { label: '播放/暂停', accelerator: 'Space', click: () => sendPlayerCommand('toggle-play') },
        { label: '上一首', accelerator: 'CommandOrControl+Left', click: () => sendPlayerCommand('previous') },
        { label: '下一首', accelerator: 'CommandOrControl+Right', click: () => sendPlayerCommand('next') }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '迷你模式', accelerator: 'CommandOrControl+M', click: () => sendPlayerCommand('toggle-mini') },
        {
          label: '桌面歌词',
          accelerator: 'CommandOrControl+L',
          click: () => sendPlayerCommand('show-desktop-lyrics')
        },
        { label: '播放列表窗口', accelerator: 'CommandOrControl+1', click: () => sendPlayerCommand('show-playlist-window') },
        { label: '歌词秀窗口', accelerator: 'CommandOrControl+2', click: () => sendPlayerCommand('show-lyrics-window') },
        { label: '均衡器窗口', accelerator: 'CommandOrControl+3', click: () => sendPlayerCommand('show-equalizer-window') },
        { label: '切换皮肤', accelerator: 'CommandOrControl+Shift+S', click: () => sendPlayerCommand('cycle-skin') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' }
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createTray(): void {
  tray = new Tray(createTrayImage())
  tray.setToolTip('Qian Neo')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '显示 Qian Neo',
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            createWindow()
          } else {
            mainWindow.show()
          }
        }
      },
      { type: 'separator' },
      { label: '播放/暂停', click: () => sendPlayerCommand('toggle-play') },
      { label: '上一首', click: () => sendPlayerCommand('previous') },
      { label: '下一首', click: () => sendPlayerCommand('next') },
      { type: 'separator' },
      { label: '桌面歌词', click: () => sendPlayerCommand('show-desktop-lyrics') },
      { label: '播放列表窗口', click: () => sendPlayerCommand('show-playlist-window') },
      { label: '歌词秀窗口', click: () => sendPlayerCommand('show-lyrics-window') },
      { label: '均衡器窗口', click: () => sendPlayerCommand('show-equalizer-window') },
      { label: '迷你模式', click: () => sendPlayerCommand('toggle-mini') },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() }
    ])
  )
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      return
    }
    if (mainWindow?.isVisible()) {
      mainWindow.focus()
      return
    }
    mainWindow?.show()
  })
}

function registerGlobalShortcuts(): void {
  const shortcuts: Array<[string, PlayerCommand]> = [
    ['MediaPlayPause', 'toggle-play'],
    ['MediaNextTrack', 'next'],
    ['MediaPreviousTrack', 'previous']
  ]

  for (const [accelerator, command] of shortcuts) {
    globalShortcut.register(accelerator, () => sendPlayerCommand(command))
  }
}

function loadRenderer(window: BrowserWindow, hash?: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    if (hash) url.hash = hash
    void window.loadURL(url.toString())
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  }
}

function createDesktopLyricsWindow(): BrowserWindow {
  if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
    desktopLyricsWindow.show()
    desktopLyricsWindow.webContents.send('desktop-lyrics:update', latestDesktopLyric)
    return desktopLyricsWindow
  }

  desktopLyricsWindow = new BrowserWindow({
    width: 820,
    height: 112,
    ...getSavedWindowOptions('desktop-lyrics'),
    minWidth: 520,
    minHeight: 88,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#00000000',
    title: 'Qian Neo Desktop Lyrics',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  desktopLyricsWindow.once('ready-to-show', () => {
    desktopLyricsWindow?.show()
    desktopLyricsWindow?.webContents.send('desktop-lyrics:update', latestDesktopLyric)
  })

  desktopLyricsWindow.on('closed', () => {
    desktopLyricsWindow = null
  })

  registerWindowLayout(desktopLyricsWindow, 'desktop-lyrics')
  loadRenderer(desktopLyricsWindow, 'desktop-lyrics')
  return desktopLyricsWindow
}

function createPanelWindow(kind: PanelWindowKind): BrowserWindow {
  const existing = panelWindows.get(kind)
  if (existing && !existing.isDestroyed()) {
    existing.show()
    existing.focus()
    existing.webContents.send('panels:update', latestPanelSnapshot)
    return existing
  }

  const config = PANEL_WINDOW_CONFIG[kind]
  const panelRole: WindowRole = `panel-${kind}`
  const panelWindow = new BrowserWindow({
    width: config.width,
    height: config.height,
    ...getInitialWindowOptions(panelRole),
    minWidth: config.minWidth,
    minHeight: config.minHeight,
    frame: false,
    show: false,
    backgroundColor: '#101014',
    title: config.title,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  panelWindow.once('ready-to-show', () => {
    panelWindow.show()
    panelWindow.webContents.send('panels:update', latestPanelSnapshot)
  })

  panelWindow.on('closed', () => {
    panelWindows.delete(kind)
  })

  panelWindows.set(kind, panelWindow)
  registerWindowLayout(panelWindow, panelRole)
  loadRenderer(panelWindow, `panel-${kind}`)
  return panelWindow
}

function togglePanelWindow(kind: PanelWindowKind): boolean {
  const existing = panelWindows.get(kind)
  if (existing && !existing.isDestroyed()) {
    if (existing.isVisible()) {
      existing.hide()
      return false
    }

    existing.show()
    existing.focus()
    existing.webContents.send('panels:update', latestPanelSnapshot)
    return true
  }

  createPanelWindow(kind)
  return true
}

function isPanelWindowVisible(kind: PanelWindowKind): boolean {
  const existing = panelWindows.get(kind)
  return Boolean(existing && !existing.isDestroyed() && existing.isVisible())
}

function createDefaultPanelWindows(): void {
  for (const kind of PANEL_WINDOW_KINDS) {
    createPanelWindow(kind)
  }
}

function parsePlaylist(raw: string, playlistPath: string): string[] {
  const root = dirname(playlistPath)
  const lines = raw.split(/\r?\n/).map((line) => line.trim())
  const paths: string[] = []

  for (const line of lines) {
    if (!line || line.startsWith('#') || line.startsWith('[')) {
      continue
    }

    const plsMatch = line.match(/^File\d+=(.+)$/i)
    const value = plsMatch?.[1] || line
    if (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\')) {
      paths.push(value)
    } else {
      paths.push(join(root, value))
    }
  }

  return paths
}

function serializeM3u(tracks: AudioTrack[]): string {
  const lines = ['#EXTM3U']
  for (const track of tracks) {
    const seconds = Number.isFinite(track.duration) ? Math.round(track.duration) : -1
    const label = [track.artist, track.title].filter(Boolean).join(' - ') || track.fileName
    lines.push(`#EXTINF:${seconds},${label}`, track.playbackPath || track.path)
  }
  return `${lines.join('\n')}\n`
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: MAIN_WINDOW_CONFIG.width,
    height: MAIN_WINDOW_CONFIG.height,
    ...getInitialWindowOptions('main'),
    minWidth: MAIN_WINDOW_CONFIG.minWidth,
    minHeight: MAIN_WINDOW_CONFIG.minHeight,
    resizable: true,
    show: false,
    frame: false,
    backgroundColor: '#101014',
    title: 'Qian Neo',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    createDefaultPanelWindows()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      event.preventDefault()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    for (const panelWindow of panelWindows.values()) {
      if (!panelWindow.isDestroyed()) {
        panelWindow.close()
      }
    }
    panelWindows.clear()
    if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
      desktopLyricsWindow.close()
    }
  })

  loadRenderer(mainWindow)
  registerWindowLayout(mainWindow, 'main')
  registerMainWindowPanelDrag(mainWindow)
}

app.whenReady().then(() => {
  protocol.handle('qian-media', async (request) => {
    const filePath = decodeMediaPathFromUrl(request.url)
    await access(filePath)
    return net.fetch(pathToFileURL(filePath).toString())
  })

  protocol.handle('qian-transcode', createTranscodedAudioResponse)

  ipcMain.handle('library:choose-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open local music',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Audio',
          extensions: Array.from(AUDIO_EXTENSIONS).map((ext) => ext.slice(1))
        }
      ]
    })

    return result.canceled ? [] : inspectPaths(result.filePaths)
  })

  ipcMain.handle('library:choose-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open local music folder',
      properties: ['openDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return []
    }

    const files = await scanDirectory(result.filePaths[0])
    return inspectPaths(files)
  })

  ipcMain.handle('library:inspect-paths', async (_event, paths: unknown) => {
    if (!Array.isArray(paths)) {
      return []
    }

    return inspectPaths(paths.filter((path): path is string => typeof path === 'string'))
  })

  ipcMain.handle('player:send-command', (_event, message: unknown) => {
    if (!message || typeof message !== 'object') {
      return
    }

    const candidate = message as PlayerCommandMessage
    if (typeof candidate.command !== 'string') {
      return
    }

    sendPlayerCommand(candidate)
  })

  ipcMain.handle('panels:show', (_event, kind: unknown) => {
    if (!isPanelWindowKind(kind)) {
      return false
    }

    createPanelWindow(kind)
    return true
  })

  ipcMain.handle('panels:toggle', (_event, kind: unknown) => {
    if (!isPanelWindowKind(kind)) {
      return false
    }

    return togglePanelWindow(kind)
  })

  ipcMain.handle('panels:is-visible', (_event, kind: unknown) => {
    if (!isPanelWindowKind(kind)) {
      return false
    }

    return isPanelWindowVisible(kind)
  })

  ipcMain.handle('panels:update', (_event, snapshot: unknown) => {
    if (!snapshot || typeof snapshot !== 'object') {
      return
    }

    const candidate = snapshot as PanelWindowSnapshot
    latestPanelSnapshot = {
      skin: candidate.skin || 'myth-purple',
      tracks: Array.isArray(candidate.tracks) ? candidate.tracks : [],
      activeTrackId: candidate.activeTrackId || null,
      activeLyricIndex: Number.isFinite(candidate.activeLyricIndex) ? candidate.activeLyricIndex : -1,
      lyrics: Array.isArray(candidate.lyrics) ? candidate.lyrics : [],
      eqBands: Array.isArray(candidate.eqBands) ? candidate.eqBands : [],
      isPlaying: Boolean(candidate.isPlaying),
      currentTime: Number.isFinite(candidate.currentTime) ? candidate.currentTime : 0,
      duration: Number.isFinite(candidate.duration) ? candidate.duration : 0,
      title: candidate.title || 'Qian Neo',
      artist: candidate.artist || ''
    }
    broadcastPanelSnapshot()
  })

  ipcMain.handle('playlist:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import playlist',
      properties: ['openFile'],
      filters: [
        {
          name: 'Playlists',
          extensions: ['m3u', 'm3u8', 'pls']
        }
      ]
    })

    if (result.canceled || result.filePaths.length === 0) {
      return []
    }

    const playlistPath = result.filePaths[0]
    const raw = await readFile(playlistPath, 'utf8')
    return inspectPaths(parsePlaylist(raw, playlistPath))
  })

  ipcMain.handle('playlist:export-m3u', async (_event, tracks: unknown) => {
    if (!Array.isArray(tracks)) {
      return false
    }

    const cleanTracks = tracks.filter((track): track is AudioTrack => {
      return Boolean(track && typeof track === 'object' && typeof (track as AudioTrack).path === 'string')
    })

    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export playlist',
      defaultPath: 'Qian Neo Playlist.m3u8',
      filters: [
        {
          name: 'M3U8 Playlist',
          extensions: ['m3u8']
        }
      ]
    })

    if (result.canceled || !result.filePath) {
      return false
    }

    await writeFile(result.filePath, serializeM3u(cleanTracks), 'utf8')
    return true
  })

  ipcMain.handle('converter:convert-track', async (event, track: unknown, format: unknown): Promise<ConversionResult> => {
    if (!track || typeof track !== 'object') {
      return { ok: false, error: 'No track selected' }
    }

    if (format !== 'wav' && format !== 'mp3' && format !== 'flac' && format !== 'm4a') {
      return { ok: false, error: 'Unsupported conversion format' }
    }

    const audioTrack = track as AudioTrack
    const preset = getConversionPreset(format)
    const parentWindow = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const defaultName = `${sanitizeFileName(audioTrack.title || audioTrack.fileName)}.${preset.extension}`
    const saveOptions = {
      title: 'Convert local audio',
      defaultPath: defaultName,
      filters: [
        {
          name: preset.filterName,
          extensions: [preset.extension]
        }
      ]
    }
    const result = parentWindow
      ? await dialog.showSaveDialog(parentWindow, saveOptions)
      : await dialog.showSaveDialog(saveOptions)

    if (result.canceled || !result.filePath) {
      return { ok: false }
    }

    try {
      await convertTrackWithFfmpeg(audioTrack, format, result.filePath)
      return { ok: true, outputPath: result.filePath }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Conversion failed'
      }
    }
  })

  ipcMain.handle('lyrics:read-near-track', async (_event, trackPath: unknown): Promise<LyricPayload> => {
    if (typeof trackPath !== 'string') {
      return { sourcePath: null, raw: '' }
    }

    const base = basename(trackPath, extname(trackPath))
    const parent = dirname(trackPath)
    const candidates = [join(parent, `${base}.lrc`), join(parent, `${base}.txt`)]

    for (const candidate of candidates) {
      try {
        const raw = await readFile(candidate, 'utf8')
        return { sourcePath: candidate, raw }
      } catch {
        // Continue to next likely lyric file.
      }
    }

    return { sourcePath: null, raw: '' }
  })

  ipcMain.handle('settings:load', () => loadPersistedState())

  ipcMain.handle('settings:save', async (_event, state: unknown) => {
    return savePersistedState(state as QianAppState)
  })

  ipcMain.handle('settings:reveal', () => {
    shell.showItemInFolder(getStatePath())
  })

  ipcMain.handle('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.handle('window:toggle-maximize', (event) => {
    const targetWindow = BrowserWindow.fromWebContents(event.sender)
    if (!targetWindow) return false
    if (targetWindow.isMaximized()) {
      targetWindow.unmaximize()
      return false
    }
    targetWindow.maximize()
    return true
  })

  ipcMain.handle('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  ipcMain.handle('window:toggle-always-on-top', (event) => {
    const targetWindow = BrowserWindow.fromWebContents(event.sender)
    if (!targetWindow) return false
    const next = !targetWindow.isAlwaysOnTop()
    targetWindow.setAlwaysOnTop(next)
    return next
  })

  ipcMain.handle('desktop-lyrics:show', () => {
    createDesktopLyricsWindow()
    return true
  })

  ipcMain.handle('desktop-lyrics:hide', () => {
    desktopLyricsWindow?.hide()
  })

  ipcMain.handle('desktop-lyrics:update', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') {
      return
    }

    const candidate = payload as DesktopLyricPayload
    latestDesktopLyric = {
      skin: candidate.skin || 'myth-purple',
      title: candidate.title || 'Qian Neo',
      artist: candidate.artist || '',
      line: candidate.line || 'Qian Neo',
      previousLine: candidate.previousLine || '',
      nextLine: candidate.nextLine || '',
      isPlaying: Boolean(candidate.isPlaying)
    }
    desktopLyricsWindow?.webContents.send('desktop-lyrics:update', latestDesktopLyric)
  })

  createWindow()
  createApplicationMenu()
  createTray()
  registerGlobalShortcuts()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
