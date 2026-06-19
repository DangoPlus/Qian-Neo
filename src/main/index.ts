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
import { access, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULT_CONVERSION_NAMING_TEMPLATE, DEFAULT_ENCODER_PRESET_BY_FORMAT } from '../shared/conversion'
import { getBuiltInSkinCssClass, getSkinManifest, isBuiltInSkinId, isSkinId, SKINS } from '../shared/skins'
import type {
  AudioTrack,
  ClassicDragPointer,
  ClassicLayoutPreset,
  ClassicWindowBounds,
  ClassicWindowRole,
  ConversionEncoderPresetId,
  ConversionFormat,
  ConversionHistoryEntry,
  ConversionLogExportResult,
  ConversionQueueItem,
  ConversionQueueSnapshot,
  ConversionResult,
  DesktopLyricPayload,
  LayoutPresetTransferResult,
  LyricPayload,
  PanelWindowKind,
  PanelWindowSnapshot,
  PlayerCommand,
  PlayerCommandMessage,
  QianAppState,
  SkinAssetFile,
  SkinAssetPackage,
  SkinAssetRole,
  SkinId,
  SkinImportResult,
  SkinManifest,
  SkinWindowGeometry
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
let activeSkinId: SkinId = 'myth-purple'
let latestDesktopLyric: DesktopLyricPayload = {
  skin: 'myth-purple',
  title: 'Qian Neo',
  artist: '',
  line: 'Qian Neo',
  previousLine: '',
  nextLine: '',
  isPlaying: false,
  opacity: 0.92,
  locked: false
}
let latestPanelSnapshot: PanelWindowSnapshot = {
  skin: 'myth-purple',
  tracks: [],
  activeTrackId: null,
  activeLyricIndex: -1,
  lyrics: [],
  eqBands: [],
  eqAnalyzerLevels: [],
  eqAnalyzerPeaks: [],
  eqAnalyzerMode: 'spectrum',
  eqPeakHoldEnabled: false,
  eqEnabled: true,
  eqPresetId: 'flat',
  eqPreamp: 0,
  userEqPresets: [],
  lyricOffset: 0,
  lyricFontScale: 1,
  lyricDisplayPresetId: 'standard',
  userLyricDisplayPresets: [],
  desktopLyricsOpacity: 0.92,
  desktopLyricsLocked: false,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  title: 'Qian Neo',
  artist: ''
}
let conversionBatchTracks: AudioTrack[] = []
let conversionCancelRequested = false
let conversionBatchAbortController: AbortController | null = null

type WindowRole = ClassicWindowRole | 'desktop-lyrics'

type PersistedWindowBounds = ClassicWindowBounds

type WindowLayout = Partial<Record<WindowRole, PersistedWindowBounds>>
  & {
    layoutVersion?: number
  }

const CLASSIC_DOCK_ENTER_DISTANCE = 18
const CLASSIC_DOCK_RELEASE_DISTANCE = 30
const CLASSIC_DOCK_ALIGN_DISTANCE = 12
const CLASSIC_DOCK_GAP = 0
const CLASSIC_DOCK_MIN_OVERLAP = 24
const CLASSIC_DOCK_MIN_OVERLAP_RATIO = 0.15
const CLASSIC_WINDOW_GAP = CLASSIC_DOCK_GAP
const CLASSIC_LAYOUT_VERSION = 6
const CLASSIC_MIN_SCALE_RATIO = 0.75
const CLASSIC_MAX_SCALE_RATIO = 1.65
const MAX_TRANSCODE_CACHE_BYTES = 2 * 1024 * 1024 * 1024
const MAX_CONVERSION_HISTORY = 20
const MAX_LAYOUT_PRESETS = 12
let conversionQueueSnapshot: ConversionQueueSnapshot = createIdleConversionQueueSnapshot()
const WINDOW_LAYOUT_PERSIST_DEBOUNCE_MS = 250
const DRAG_SESSION_DEBUG = process.env.DEBUG_DRAG_SESSION === '1'
const PANEL_WINDOW_TITLES: Record<PanelWindowKind, string> = {
  playlist: 'Qian Neo - 播放列表',
  lyrics: 'Qian Neo - 歌词秀',
  equalizer: 'Qian Neo - 均衡器'
}
const PANEL_WINDOW_KINDS: PanelWindowKind[] = ['playlist', 'lyrics', 'equalizer']
const CLASSIC_LAYOUT_ROLES: ClassicWindowRole[] = ['main', 'panel-playlist', 'panel-lyrics', 'panel-equalizer']
const LAYOUT_PRESET_BUNDLE_TYPE = 'qian-neo-layout-presets'
let windowLayoutCache: WindowLayout | null = null
const layoutSaveTimers = new Map<WindowRole, NodeJS.Timeout>()
const transcodeJobs = new Map<string, Promise<string>>()

type ClassicWindowEntry = {
  role: ClassicWindowRole
  window: BrowserWindow
  bounds: Electron.Rectangle
}

type ClassicDockEdge = 'left' | 'right' | 'top' | 'bottom'
type ClassicDockAxis = 'x' | 'y'
type ClassicDockSourceRole = ClassicWindowRole | 'group'
type ClassicDockTargetRole = ClassicWindowRole | 'screen'

type ClassicDockRelationship = {
  sourceRole: ClassicDockSourceRole
  targetRole: ClassicDockTargetRole
  sourceEdge: ClassicDockEdge
  targetEdge: ClassicDockEdge
  axis: ClassicDockAxis
  alignSourceEdge?: ClassicDockEdge
  alignTargetEdge?: ClassicDockEdge
}

type ClassicDockCandidate = ClassicDockRelationship & {
  deltaX: number
  deltaY: number
  edgeDistance: number
  alignDistance: number
  targetRank: number
  sourceRank: number
}

type ClassicDragSession = {
  id: number
  role: ClassicWindowRole
  pointerStart: ClassicDragPointer
  movingRoles: ClassicWindowRole[]
  startBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
  allStartBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
  freeBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
  appliedBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
  activeDocks: ClassicDockRelationship[]
}

let classicDragSession: ClassicDragSession | null = null
let classicDragSessionId = 0

function debugDragSession(message: string, details: Record<string, unknown> = {}): void {
  if (!DRAG_SESSION_DEBUG) {
    return
  }

  console.debug(`[drag-session] ${message}`, details)
}

function readPersistedSkinIdSync(): SkinId {
  for (const statePath of [getStatePath(), getLegacyStatePath()]) {
    try {
      const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as Partial<QianAppState>
      if (isSkinId(parsed.skin)) {
        return parsed.skin
      }
    } catch {
      // Try the next known state path.
    }
  }

  return 'myth-purple'
}

function getActiveSkinId(): SkinId {
  return isSkinId(activeSkinId) ? activeSkinId : 'myth-purple'
}

function getRoleSkinGeometry(role: WindowRole): SkinWindowGeometry | null {
  const manifest = getAvailableSkinManifest(getActiveSkinId())
  switch (role) {
    case 'main':
      return manifest.windows.main
    case 'panel-playlist':
      return manifest.windows.playlist
    case 'panel-lyrics':
      return manifest.windows.lyrics
    case 'panel-equalizer':
      return manifest.windows.equalizer
    default:
      return null
  }
}

function getRoleConfig(role: WindowRole): SkinWindowGeometry | null {
  return getRoleSkinGeometry(role)
}

function decodeMediaPathFromUrl(url: string): string {
  const parsed = new URL(url)
  const token = parsed.hostname === 'local' ? parsed.pathname.slice(1) : parsed.hostname
  return Buffer.from(token, 'base64url').toString('utf8')
}

function encodeMediaPath(filePath: string): string {
  return Buffer.from(filePath, 'utf8').toString('base64url')
}

function createLocalMediaUrl(filePath: string): string {
  return `qian-media://local/${encodeMediaPath(filePath)}`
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

function normalizeConversionNamingTemplate(value: unknown): string {
  if (typeof value !== 'string') {
    return DEFAULT_CONVERSION_NAMING_TEMPLATE
  }

  const normalized = value.replace(/\s+/g, ' ').trim().slice(0, 96)
  return normalized || DEFAULT_CONVERSION_NAMING_TEMPLATE
}

function isConversionFormat(value: unknown): value is ConversionFormat {
  return value === 'wav' || value === 'mp3' || value === 'flac' || value === 'm4a'
}

function isConversionEncoderPresetId(value: unknown): value is ConversionEncoderPresetId {
  return (
    value === 'wav-pcm16' ||
    value === 'wav-pcm24' ||
    value === 'mp3-small' ||
    value === 'mp3-standard' ||
    value === 'mp3-high' ||
    value === 'flac-fast' ||
    value === 'flac-balanced' ||
    value === 'flac-archive' ||
    value === 'm4a-small' ||
    value === 'm4a-standard' ||
    value === 'm4a-high'
  )
}

function getEncoderPresetFormat(presetId: ConversionEncoderPresetId): ConversionFormat {
  if (presetId.startsWith('wav-')) return 'wav'
  if (presetId.startsWith('mp3-')) return 'mp3'
  if (presetId.startsWith('flac-')) return 'flac'
  return 'm4a'
}

function normalizeConversionEncoderPresetId(
  format: ConversionFormat | null | undefined,
  value: unknown
): ConversionEncoderPresetId {
  const fallback = DEFAULT_ENCODER_PRESET_BY_FORMAT[format || 'wav']
  if (!isConversionEncoderPresetId(value)) {
    return fallback
  }

  return getEncoderPresetFormat(value) === format ? value : fallback
}

function isEqAnalyzerMode(value: unknown): value is 'spectrum' | 'mirror' | 'dots' {
  return value === 'spectrum' || value === 'mirror' || value === 'dots'
}

function isAudioTrackLike(value: unknown): value is AudioTrack {
  if (!value || typeof value !== 'object') {
    return false
  }

  const track = value as AudioTrack
  return typeof track.id === 'string' && typeof track.path === 'string' && typeof track.fileName === 'string'
}

function createIdleConversionQueueSnapshot(): ConversionQueueSnapshot {
  return {
    status: 'idle',
    format: null,
    outputDir: null,
    namingTemplate: DEFAULT_CONVERSION_NAMING_TEMPLATE,
    encoderPresetId: DEFAULT_ENCODER_PRESET_BY_FORMAT.wav,
    total: 0,
    completed: 0,
    failed: 0,
    currentIndex: -1,
    items: []
  }
}

function createConversionQueueError(message: string): ConversionQueueSnapshot {
  return {
    ...createIdleConversionQueueSnapshot(),
    status: 'failed',
    error: message,
    finishedAt: Date.now()
  }
}

function getConversionHistoryPath(): string {
  return join(app.getPath('userData'), 'qian-neo-conversion-history.json')
}

function cloneConversionQueueSnapshot(snapshot: ConversionQueueSnapshot): ConversionQueueSnapshot {
  return {
    ...snapshot,
    items: snapshot.items.map((item) => ({ ...item }))
  }
}

function normalizeConversionQueueItem(value: unknown): ConversionQueueItem | null {
  if (!isRecord(value) || !isConversionFormat(value.format)) {
    return null
  }

  if (
    value.status !== 'pending' &&
    value.status !== 'running' &&
    value.status !== 'done' &&
    value.status !== 'failed' &&
    value.status !== 'canceled'
  ) {
    return null
  }

  return {
    id: typeof value.id === 'string' ? value.id : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    trackId: typeof value.trackId === 'string' ? value.trackId : '',
    title: typeof value.title === 'string' ? value.title : 'Unknown Track',
    fileName: typeof value.fileName === 'string' ? value.fileName : '',
    format: value.format,
    outputPath: typeof value.outputPath === 'string' ? value.outputPath : '',
    status: value.status,
    progress: Number.isFinite(Number(value.progress)) ? Math.max(0, Math.min(1, Number(value.progress))) : undefined,
    processedSeconds: Number.isFinite(Number(value.processedSeconds)) ? Math.max(0, Number(value.processedSeconds)) : undefined,
    etaSeconds: Number.isFinite(Number(value.etaSeconds)) ? Math.max(0, Number(value.etaSeconds)) : undefined,
    speed: typeof value.speed === 'string' ? value.speed : undefined,
    bitrate: typeof value.bitrate === 'string' ? value.bitrate : undefined,
    error: typeof value.error === 'string' ? value.error : undefined
  }
}

function normalizeConversionHistoryEntry(value: unknown): ConversionHistoryEntry | null {
  if (!isRecord(value)) {
    return null
  }

  if (value.status !== 'finished' && value.status !== 'canceled' && value.status !== 'failed') {
    return null
  }

  const items = Array.isArray(value.items) ? value.items.map(normalizeConversionQueueItem).filter(Boolean) : []
  const finishedAt = Number(value.finishedAt)
  const startedAt = Number(value.startedAt)

  return {
    id:
      typeof value.id === 'string' && value.id
        ? value.id
        : `${Number.isFinite(finishedAt) ? finishedAt : Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    status: value.status,
    format: isConversionFormat(value.format) ? value.format : null,
    outputDir: typeof value.outputDir === 'string' ? value.outputDir : null,
    namingTemplate: normalizeConversionNamingTemplate(value.namingTemplate),
    encoderPresetId: normalizeConversionEncoderPresetId(
      isConversionFormat(value.format) ? value.format : null,
      value.encoderPresetId
    ),
    total: Number.isFinite(Number(value.total)) ? Number(value.total) : items.length,
    completed: Number.isFinite(Number(value.completed)) ? Number(value.completed) : items.filter((item) => item?.status === 'done').length,
    failed: Number.isFinite(Number(value.failed)) ? Number(value.failed) : items.filter((item) => item?.status === 'failed').length,
    startedAt: Number.isFinite(startedAt) ? startedAt : undefined,
    finishedAt: Number.isFinite(finishedAt) ? finishedAt : Date.now(),
    items: items as ConversionQueueItem[],
    error: typeof value.error === 'string' ? value.error : undefined
  }
}

function loadConversionHistorySync(): ConversionHistoryEntry[] {
  try {
    const parsed = JSON.parse(readFileSync(getConversionHistoryPath(), 'utf8')) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }

    return parsed
      .map(normalizeConversionHistoryEntry)
      .filter((entry): entry is ConversionHistoryEntry => Boolean(entry))
      .sort((a, b) => b.finishedAt - a.finishedAt)
      .slice(0, MAX_CONVERSION_HISTORY)
  } catch {
    return []
  }
}

async function saveConversionHistory(entries: ConversionHistoryEntry[]): Promise<void> {
  await writeFile(getConversionHistoryPath(), JSON.stringify(entries.slice(0, MAX_CONVERSION_HISTORY), null, 2), 'utf8')
}

async function appendConversionHistoryEntry(entry: ConversionHistoryEntry): Promise<void> {
  const next = [entry, ...loadConversionHistorySync().filter((item) => item.id !== entry.id)].slice(0, MAX_CONVERSION_HISTORY)
  await saveConversionHistory(next)
}

async function archiveConversionQueueSnapshot(snapshot: ConversionQueueSnapshot): Promise<void> {
  if (snapshot.status !== 'finished' && snapshot.status !== 'canceled' && snapshot.status !== 'failed') {
    return
  }

  const finishedAt = snapshot.finishedAt || Date.now()
  const entry: ConversionHistoryEntry = {
    id: `${finishedAt}-${Math.random().toString(36).slice(2, 8)}`,
    status: snapshot.status,
    format: snapshot.format,
    outputDir: snapshot.outputDir,
    namingTemplate: snapshot.namingTemplate,
    encoderPresetId: snapshot.encoderPresetId,
    total: snapshot.total,
    completed: snapshot.completed,
    failed: snapshot.failed,
    startedAt: snapshot.startedAt,
    finishedAt,
    items: snapshot.items.map((item) => ({ ...item })),
    error: snapshot.error
  }
  await appendConversionHistoryEntry(entry)
}

async function archiveSingleConversionResult(
  track: AudioTrack,
  format: ConversionFormat,
  encoderPresetId: ConversionEncoderPresetId,
  outputPath: string
): Promise<void> {
  const finishedAt = Date.now()
  await appendConversionHistoryEntry({
    id: `${finishedAt}-${Math.random().toString(36).slice(2, 8)}`,
    status: 'finished',
    format,
    outputDir: dirname(outputPath),
    namingTemplate: DEFAULT_CONVERSION_NAMING_TEMPLATE,
    encoderPresetId,
    total: 1,
    completed: 1,
    failed: 0,
    startedAt: finishedAt,
    finishedAt,
    items: [
      {
        id: `${finishedAt}-${track.id}`,
        trackId: track.id,
        title: track.title || track.fileName,
        fileName: track.fileName,
        format,
        outputPath,
        status: 'done'
      }
    ]
  })
}

async function archiveConversionQueueSnapshotSafely(snapshot: ConversionQueueSnapshot): Promise<void> {
  try {
    await archiveConversionQueueSnapshot(snapshot)
  } catch {
    // Conversion results are authoritative even if history persistence fails.
  }
}

function serializeConversionHistoryLog(entries: ConversionHistoryEntry[]): string {
  return JSON.stringify(
    {
      manifestVersion: 1,
      type: 'qian-neo-conversion-log',
      exportedAt: Date.now(),
      entries
    },
    null,
    2
  )
}

function broadcastConversionQueueSnapshot(): void {
  const snapshot = cloneConversionQueueSnapshot(conversionQueueSnapshot)
  BrowserWindow.getAllWindows().forEach((window) => {
    window.webContents.send('converter:batch-update', snapshot)
  })
}

let lastConversionProgressBroadcastAt = 0

function refreshConversionAggregateProgress(): void {
  if (conversionQueueSnapshot.total <= 0) {
    conversionQueueSnapshot = {
      ...conversionQueueSnapshot,
      progress: undefined,
      etaSeconds: undefined,
      speed: undefined
    }
    return
  }

  const runningItem = conversionQueueSnapshot.items[conversionQueueSnapshot.currentIndex]
  const settledProgress = conversionQueueSnapshot.items.reduce((total, item) => {
    if (item.status === 'done' || item.status === 'failed' || item.status === 'canceled') {
      return total + 1
    }
    return total + clampRatio(item.progress ?? 0)
  }, 0)

  conversionQueueSnapshot = {
    ...conversionQueueSnapshot,
    progress: clampRatio(settledProgress / conversionQueueSnapshot.total),
    etaSeconds: runningItem?.etaSeconds,
    speed: runningItem?.speed
  }
}

function broadcastConversionQueueProgress(force = false): void {
  const now = Date.now()
  if (!force && now - lastConversionProgressBroadcastAt < 250) {
    return
  }

  lastConversionProgressBroadcastAt = now
  refreshConversionAggregateProgress()
  broadcastConversionQueueSnapshot()
}

function updateConversionQueueItemProgress(index: number, progress: ConversionProgressUpdate): void {
  const item = conversionQueueSnapshot.items[index]
  if (!item || item.status !== 'running') {
    return
  }

  conversionQueueSnapshot.items[index] = {
    ...item,
    progress: progress.progress ?? item.progress,
    processedSeconds: progress.processedSeconds ?? item.processedSeconds,
    etaSeconds: progress.etaSeconds,
    speed: progress.speed ?? item.speed,
    bitrate: progress.bitrate ?? item.bitrate
  }
  broadcastConversionQueueProgress()
}

async function doesPathExist(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

function getConversionOutputName(track: AudioTrack, template: string, index: number, format: ConversionFormat): string {
  const title = track.title || track.fileName
  const values: Record<string, string> = {
    index: String(index + 1).padStart(2, '0'),
    artist: track.artist && track.artist !== 'Unknown Artist' ? track.artist : '',
    title,
    album: track.album || '',
    file: basename(track.fileName || track.path, extname(track.fileName || track.path)),
    format: format.toUpperCase()
  }
  const rendered = normalizeConversionNamingTemplate(template).replace(/\{(index|artist|title|album|file|format)\}/g, (_match, key: string) => {
    return values[key] || ''
  })
  return rendered
    .replace(/\s+-\s+-\s+/g, ' - ')
    .replace(/^\s*[-_.]+\s*/, '')
    .replace(/\s*[-_.]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim() || title
}

async function createUniqueConversionOutputPath(
  outputDir: string,
  track: AudioTrack,
  extension: string,
  namingTemplate: string,
  trackIndex: number,
  format: ConversionFormat,
  usedPaths: Set<string>
): Promise<string> {
  const baseName = sanitizeFileName(getConversionOutputName(track, namingTemplate, trackIndex, format)).slice(0, 120) || 'Qian Neo Track'
  let index = 0

  while (true) {
    const suffix = index === 0 ? '' : ` (${index + 1})`
    const candidate = join(outputDir, `${baseName}${suffix}.${extension}`)
    if (!usedPaths.has(candidate) && !(await doesPathExist(candidate))) {
      usedPaths.add(candidate)
      return candidate
    }
    index += 1
  }
}

function getConversionPreset(format: ConversionFormat, encoderPresetId?: ConversionEncoderPresetId): {
  id: ConversionEncoderPresetId
  extension: string
  filterName: string
  ffmpegArgs: string[]
} {
  const id = normalizeConversionEncoderPresetId(format, encoderPresetId)

  switch (format) {
    case 'mp3':
      if (id === 'mp3-small') {
        return {
          id,
          extension: 'mp3',
          filterName: 'MP3 Audio',
          ffmpegArgs: ['-codec:a', 'libmp3lame', '-b:a', '128k']
        }
      }
      if (id === 'mp3-high') {
        return {
          id,
          extension: 'mp3',
          filterName: 'MP3 Audio',
          ffmpegArgs: ['-codec:a', 'libmp3lame', '-b:a', '320k']
        }
      }
      return {
        id,
        extension: 'mp3',
        filterName: 'MP3 Audio',
        ffmpegArgs: ['-codec:a', 'libmp3lame', '-b:a', '192k']
      }
    case 'flac':
      if (id === 'flac-fast') {
        return {
          id,
          extension: 'flac',
          filterName: 'FLAC Audio',
          ffmpegArgs: ['-codec:a', 'flac', '-compression_level', '0']
        }
      }
      if (id === 'flac-archive') {
        return {
          id,
          extension: 'flac',
          filterName: 'FLAC Audio',
          ffmpegArgs: ['-codec:a', 'flac', '-compression_level', '8']
        }
      }
      return {
        id,
        extension: 'flac',
        filterName: 'FLAC Audio',
        ffmpegArgs: ['-codec:a', 'flac', '-compression_level', '5']
      }
    case 'm4a':
      if (id === 'm4a-small') {
        return {
          id,
          extension: 'm4a',
          filterName: 'M4A AAC Audio',
          ffmpegArgs: ['-codec:a', 'aac', '-b:a', '128k']
        }
      }
      if (id === 'm4a-high') {
        return {
          id,
          extension: 'm4a',
          filterName: 'M4A AAC Audio',
          ffmpegArgs: ['-codec:a', 'aac', '-b:a', '256k']
        }
      }
      return {
        id,
        extension: 'm4a',
        filterName: 'M4A AAC Audio',
        ffmpegArgs: ['-codec:a', 'aac', '-b:a', '192k']
      }
    case 'wav':
    default:
      if (id === 'wav-pcm24') {
        return {
          id,
          extension: 'wav',
          filterName: 'WAV Audio',
          ffmpegArgs: ['-codec:a', 'pcm_s24le']
        }
      }
      return {
        id,
        extension: 'wav',
        filterName: 'WAV Audio',
        ffmpegArgs: ['-codec:a', 'pcm_s16le']
      }
  }
}

function getTrackPlaybackPath(track: AudioTrack): string {
  return track.playbackPath || track.path.split('#', 1)[0]
}

type ConversionProgressUpdate = {
  progress?: number
  processedSeconds?: number
  etaSeconds?: number
  speed?: string
  bitrate?: string
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }

  return Math.max(0, Math.min(1, value))
}

function getTrackConversionDuration(track: AudioTrack): number {
  if (Number.isFinite(track.duration) && track.duration > 0) {
    return track.duration
  }

  if (
    Number.isFinite(track.cueStart) &&
    Number.isFinite(track.cueEnd) &&
    typeof track.cueStart === 'number' &&
    typeof track.cueEnd === 'number' &&
    track.cueEnd > track.cueStart
  ) {
    return track.cueEnd - track.cueStart
  }

  return 0
}

function parseFfmpegClock(value: string): number | null {
  const match = value.trim().match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/)
  if (!match) {
    return null
  }

  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = Number(match[3])
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null
  }

  return hours * 3600 + minutes * 60 + seconds
}

function parseFfmpegProgressSeconds(progress: Record<string, string>): number | null {
  const micros = Number(progress.out_time_us ?? progress.out_time_ms)
  if (Number.isFinite(micros) && micros > 0) {
    return micros / 1_000_000
  }

  const seconds = parseFfmpegClock(progress.out_time ?? '')
  return seconds !== null && seconds >= 0 ? seconds : null
}

function parseFfmpegSpeedMultiplier(value: string | undefined): number | null {
  if (!value) {
    return null
  }

  const speed = Number(value.replace(/x$/i, '').trim())
  return Number.isFinite(speed) && speed > 0 ? speed : null
}

function createFfmpegProgressParser(
  track: AudioTrack,
  onProgress?: (progress: ConversionProgressUpdate) => void
): (chunk: Buffer) => void {
  const duration = getTrackConversionDuration(track)
  const progress: Record<string, string> = {}
  let buffer = ''

  const emit = () => {
    if (!onProgress) {
      return
    }

    const processedSeconds = parseFfmpegProgressSeconds(progress)
    const speed = progress.speed
    const speedMultiplier = parseFfmpegSpeedMultiplier(speed)
    const ratio = duration > 0 && processedSeconds !== null ? clampRatio(processedSeconds / duration) : undefined
    const remainingSeconds =
      duration > 0 && processedSeconds !== null ? Math.max(0, duration - processedSeconds) : undefined

    onProgress({
      progress: ratio,
      processedSeconds: processedSeconds ?? undefined,
      etaSeconds:
        remainingSeconds !== undefined && speedMultiplier ? Math.max(0, remainingSeconds / speedMultiplier) : undefined,
      speed,
      bitrate: progress.bitrate
    })
  }

  return (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''

    for (const line of lines) {
      const match = line.match(/^([a-z_]+)=(.*)$/i)
      if (!match) {
        continue
      }

      progress[match[1]] = match[2]
      if (
        match[1] === 'out_time' ||
        match[1] === 'out_time_ms' ||
        match[1] === 'out_time_us' ||
        match[1] === 'speed' ||
        match[1] === 'bitrate' ||
        match[1] === 'progress'
      ) {
        emit()
      }
    }
  }
}

async function convertTrackWithFfmpeg(
  track: AudioTrack,
  format: ConversionFormat,
  outputPath: string,
  encoderPresetId?: ConversionEncoderPresetId,
  abortSignal?: AbortSignal,
  onProgress?: (progress: ConversionProgressUpdate) => void
): Promise<void> {
  const inputPath = getTrackPlaybackPath(track)
  await access(inputPath)

  const ffmpegPath = await resolveFfmpegPath()
  if (!ffmpegPath) {
    throw new Error('FFmpeg is not available')
  }
  if (abortSignal?.aborted) {
    throw new Error('Conversion canceled')
  }

  const preset = getConversionPreset(format, encoderPresetId)
  const args = ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:2', '-nostats']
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
    const parseProgressChunk = createFfmpegProgressParser(track, onProgress)
    let isSettled = false

    const cleanup = () => {
      abortSignal?.removeEventListener('abort', abortConversion)
    }

    const settle = (callback: () => void) => {
      if (isSettled) {
        return
      }
      isSettled = true
      cleanup()
      callback()
    }

    const abortConversion = () => {
      ffmpeg.kill('SIGTERM')
      settle(() => reject(new Error('Conversion canceled')))
    }

    abortSignal?.addEventListener('abort', abortConversion, { once: true })

    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 16) {
        stderrChunks.push(chunk)
      }
      parseProgressChunk(chunk)
    })

    ffmpeg.on('error', (error) => {
      settle(() => reject(error))
    })
    ffmpeg.on('close', (code) => {
      if (code === 0) {
        onProgress?.({
          progress: 1,
          processedSeconds: getTrackConversionDuration(track),
          etaSeconds: 0,
          speed: undefined
        })
        settle(resolve)
        return
      }

      if (abortSignal?.aborted) {
        settle(() => reject(new Error('Conversion canceled')))
        return
      }

      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
      settle(() => reject(new Error(stderr || `FFmpeg exited with code ${code}`)))
    })
  })
}

function isConversionQueueActive(): boolean {
  return conversionQueueSnapshot.status === 'running' || conversionQueueSnapshot.status === 'canceling'
}

function markRemainingConversionItemsCanceled(fromIndex: number): void {
  for (let index = fromIndex; index < conversionQueueSnapshot.items.length; index += 1) {
    if (conversionQueueSnapshot.items[index].status === 'pending') {
      conversionQueueSnapshot.items[index] = {
        ...conversionQueueSnapshot.items[index],
        status: 'canceled'
      }
    }
  }
}

async function createConversionQueueItems(
  tracks: AudioTrack[],
  format: ConversionFormat,
  outputDir: string,
  namingTemplate: string,
  encoderPresetId: ConversionEncoderPresetId
): Promise<ConversionQueueItem[]> {
  const preset = getConversionPreset(format, encoderPresetId)
  const usedPaths = new Set<string>()

  const items: ConversionQueueItem[] = []
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index]
    items.push({
      id: `${Date.now()}-${index}-${track.id}`,
      trackId: track.id,
      title: track.title || track.fileName,
      fileName: track.fileName,
      format,
      outputPath: await createUniqueConversionOutputPath(outputDir, track, preset.extension, namingTemplate, index, format, usedPaths),
      status: 'pending',
      progress: 0
    })
  }

  return items
}

async function startConversionBatchInDirectory(
  tracks: AudioTrack[],
  format: ConversionFormat,
  outputDir: string,
  namingTemplate: string = DEFAULT_CONVERSION_NAMING_TEMPLATE,
  encoderPresetId?: ConversionEncoderPresetId
): Promise<ConversionQueueSnapshot> {
  if (isConversionQueueActive()) {
    return cloneConversionQueueSnapshot(conversionQueueSnapshot)
  }

  try {
    const normalizedNamingTemplate = normalizeConversionNamingTemplate(namingTemplate)
    const normalizedEncoderPresetId = normalizeConversionEncoderPresetId(format, encoderPresetId)
    const items = await createConversionQueueItems(tracks, format, outputDir, normalizedNamingTemplate, normalizedEncoderPresetId)
    conversionBatchTracks = tracks
    conversionCancelRequested = false
    conversionQueueSnapshot = {
      status: 'running',
      format,
      outputDir,
      namingTemplate: normalizedNamingTemplate,
      encoderPresetId: normalizedEncoderPresetId,
      total: items.length,
      completed: 0,
      failed: 0,
      currentIndex: -1,
      items,
      progress: 0,
      startedAt: Date.now()
    }
    broadcastConversionQueueProgress(true)

    void runConversionBatch(format, normalizedEncoderPresetId).catch(handleConversionBatchCrash)
    return cloneConversionQueueSnapshot(conversionQueueSnapshot)
  } catch (error) {
    return createConversionQueueError(error instanceof Error ? error.message : 'Batch conversion failed')
  }
}

async function runConversionBatch(format: ConversionFormat, encoderPresetId: ConversionEncoderPresetId): Promise<void> {
  for (let index = 0; index < conversionQueueSnapshot.items.length; index += 1) {
    if (conversionCancelRequested) {
      markRemainingConversionItemsCanceled(index)
      conversionQueueSnapshot = {
        ...conversionQueueSnapshot,
        status: 'canceled',
        currentIndex: -1,
        finishedAt: Date.now()
      }
      conversionBatchTracks = []
      conversionCancelRequested = false
      conversionBatchAbortController = null
      await archiveConversionQueueSnapshotSafely(conversionQueueSnapshot)
      broadcastConversionQueueProgress(true)
      return
    }

    const track = conversionBatchTracks[index]
    const item = conversionQueueSnapshot.items[index]
    conversionBatchAbortController = new AbortController()
    conversionQueueSnapshot.items[index] = {
      ...item,
      status: 'running',
      progress: 0,
      processedSeconds: 0,
      etaSeconds: undefined,
      speed: undefined,
      bitrate: undefined,
      error: undefined
    }
    conversionQueueSnapshot = {
      ...conversionQueueSnapshot,
      currentIndex: index
    }
    broadcastConversionQueueProgress(true)

    try {
      await convertTrackWithFfmpeg(
        track,
        format,
        item.outputPath,
        encoderPresetId,
        conversionBatchAbortController.signal,
        (progress) => updateConversionQueueItemProgress(index, progress)
      )
      conversionQueueSnapshot.items[index] = {
        ...conversionQueueSnapshot.items[index],
        status: 'done',
        progress: 1,
        etaSeconds: 0,
        speed: undefined
      }
      conversionQueueSnapshot = {
        ...conversionQueueSnapshot,
        completed: conversionQueueSnapshot.completed + 1
      }
    } catch (error) {
      if (conversionCancelRequested) {
        conversionQueueSnapshot.items[index] = {
          ...conversionQueueSnapshot.items[index],
          status: 'canceled',
          progress: 1,
          etaSeconds: undefined,
          speed: undefined,
          error: undefined
        }
        markRemainingConversionItemsCanceled(index + 1)
        conversionQueueSnapshot = {
          ...conversionQueueSnapshot,
          status: 'canceled',
          currentIndex: -1,
          finishedAt: Date.now()
        }
        conversionBatchTracks = []
        conversionCancelRequested = false
        conversionBatchAbortController = null
        await archiveConversionQueueSnapshotSafely(conversionQueueSnapshot)
        broadcastConversionQueueProgress(true)
        return
      }

      conversionQueueSnapshot.items[index] = {
        ...conversionQueueSnapshot.items[index],
        status: 'failed',
        progress: 1,
        etaSeconds: undefined,
        speed: undefined,
        error: error instanceof Error ? error.message : 'Conversion failed'
      }
      conversionQueueSnapshot = {
        ...conversionQueueSnapshot,
        failed: conversionQueueSnapshot.failed + 1
      }
    } finally {
      conversionBatchAbortController = null
    }

    broadcastConversionQueueProgress(true)
  }

  conversionQueueSnapshot = {
    ...conversionQueueSnapshot,
    status: 'finished',
    currentIndex: -1,
    finishedAt: Date.now()
  }
  conversionBatchTracks = []
  conversionCancelRequested = false
  await archiveConversionQueueSnapshotSafely(conversionQueueSnapshot)
  broadcastConversionQueueProgress(true)
}

async function handleConversionBatchCrash(error: unknown): Promise<void> {
  conversionQueueSnapshot = {
    ...conversionQueueSnapshot,
    status: 'failed',
    currentIndex: -1,
    finishedAt: Date.now(),
    error: error instanceof Error ? error.message : 'Batch conversion failed'
  }
  conversionBatchTracks = []
  conversionCancelRequested = false
  conversionBatchAbortController = null
  await archiveConversionQueueSnapshotSafely(conversionQueueSnapshot)
  broadcastConversionQueueProgress(true)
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

function getLayoutPresetsPath(): string {
  return join(app.getPath('userData'), 'qian-neo-layout-presets.json')
}

function getSkinsPath(): string {
  return join(app.getPath('userData'), 'qian-neo-skins.json')
}

function getSkinAssetsPath(skinId: SkinId): string {
  return join(app.getPath('userData'), 'qian-neo-skin-assets', skinId)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function sanitizeUserSkinId(value: unknown): SkinId {
  const source = typeof value === 'string' && value.trim() ? value : 'skin'
  const slug = source
    .toLowerCase()
    .replace(/^user-/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return `user-${slug || 'skin'}`
}

function normalizeSkinGeometry(
  value: unknown,
  fallback: SkinWindowGeometry,
  windowLabel = 'window',
  warnings?: string[]
): SkinWindowGeometry {
  if (!isRecord(value)) {
    warnings?.push(`${windowLabel} geometry missing; inherited bundled defaults`)
    return fallback
  }

  const width = Number(value.width)
  const height = Number(value.height)
  const minWidth = Number(value.minWidth)
  const minHeight = Number(value.minHeight)
  const normalized = {
    width: Number.isFinite(width) ? Math.min(Math.max(Math.round(width), 240), 1200) : fallback.width,
    height: Number.isFinite(height) ? Math.min(Math.max(Math.round(height), 90), 900) : fallback.height,
    minWidth: Number.isFinite(minWidth) ? Math.min(Math.max(Math.round(minWidth), 200), 1200) : fallback.minWidth,
    minHeight: Number.isFinite(minHeight) ? Math.min(Math.max(Math.round(minHeight), 80), 900) : fallback.minHeight
  }

  for (const key of ['width', 'height', 'minWidth', 'minHeight'] as const) {
    const raw = Number(value[key])
    if (!Number.isFinite(raw)) {
      warnings?.push(`${windowLabel}.${key} missing or invalid; inherited ${normalized[key]}`)
    } else if (Math.round(raw) !== normalized[key]) {
      warnings?.push(`${windowLabel}.${key} adjusted to ${normalized[key]}`)
    }
  }

  if (normalized.minWidth > normalized.width) {
    normalized.width = normalized.minWidth
    warnings?.push(`${windowLabel}.width raised to minWidth ${normalized.minWidth}`)
  }
  if (normalized.minHeight > normalized.height) {
    normalized.height = normalized.minHeight
    warnings?.push(`${windowLabel}.height raised to minHeight ${normalized.minHeight}`)
  }

  return normalized
}

function normalizeSkinAssetRole(value: unknown): SkinAssetRole {
  return value === 'background' || value === 'sprite' || value === 'font' || value === 'cursor' || value === 'other'
    ? value
    : 'other'
}

function normalizeSkinAssetRelativePath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }

  const normalized = normalize(value.trim()).replace(/\\/g, '/')
  if (isAbsolute(normalized) || normalized === '..' || normalized.startsWith('../')) {
    return null
  }

  return normalized.replace(/^\.\//, '')
}

function normalizeStoredSkinAssetPackage(value: unknown): SkinAssetPackage | undefined {
  if (!isRecord(value) || !Array.isArray(value.files)) {
    return undefined
  }

  const status =
    value.status === 'declared' ||
    value.status === 'installed' ||
    value.status === 'partial' ||
    value.status === 'missing' ||
    value.status === 'none'
      ? value.status
      : 'declared'
  const integrityStatus =
    value.integrityStatus === 'verified' ||
    value.integrityStatus === 'mismatch' ||
    value.integrityStatus === 'incomplete' ||
    value.integrityStatus === 'unchecked'
      ? value.integrityStatus
      : undefined
  const copiedAt = Number(value.copiedAt)
  const files = value.files
    .filter(isRecord)
    .map((file): SkinAssetFile => ({
      role: normalizeSkinAssetRole(file.role),
      sourceName: typeof file.sourceName === 'string' && file.sourceName ? file.sourceName : 'asset',
      targetName: typeof file.targetName === 'string' && file.targetName ? file.targetName : undefined,
      installedPath: typeof file.installedPath === 'string' && file.installedPath ? file.installedPath : undefined,
      size: Number.isFinite(Number(file.size)) ? Number(file.size) : undefined,
      expectedSize: Number.isFinite(Number(file.expectedSize)) ? Number(file.expectedSize) : undefined,
      sha256: typeof file.sha256 === 'string' && file.sha256 ? file.sha256.toLowerCase() : undefined,
      expectedSha256:
        typeof file.expectedSha256 === 'string' && file.expectedSha256 ? file.expectedSha256.toLowerCase() : undefined,
      integrity:
        file.integrity === 'verified' || file.integrity === 'mismatch' || file.integrity === 'missing'
          ? file.integrity
          : file.integrity === 'unchecked'
            ? 'unchecked'
            : undefined
    }))

  return {
    status,
    integrityStatus,
    copiedAt: Number.isFinite(copiedAt) ? copiedAt : undefined,
    files
  }
}

function normalizeSkinAssetExpectedSha256(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }

  const normalized = value.trim().toLowerCase().replace(/^sha256[:-]/, '')
  return /^[a-f0-9]{64}$/.test(normalized) ? normalized : undefined
}

function normalizeSkinAssetExpectedSize(value: unknown): number | undefined {
  const size = Number(value)
  return Number.isFinite(size) && size >= 0 ? Math.round(size) : undefined
}

type SkinAssetEntry = {
  source: string
  target: string
  role: SkinAssetRole
  expectedSize?: number
  expectedSha256?: string
}

function collectSkinAssetEntries(value: unknown, warnings: string[]): SkinAssetEntry[] {
  if (!Array.isArray(value)) {
    return []
  }

  const entries: SkinAssetEntry[] = []
  for (const item of value) {
    const source = typeof item === 'string' ? item : isRecord(item) ? item.source : null
    const normalizedSource = normalizeSkinAssetRelativePath(source)
    if (!normalizedSource) {
      warnings.push('asset source ignored; only relative package paths are allowed')
      continue
    }

    const target = isRecord(item) ? normalizeSkinAssetRelativePath(item.target) : null
    const expectedSha256 = isRecord(item)
      ? normalizeSkinAssetExpectedSha256(item.sha256 || item.expectedSha256 || item.integrity)
      : undefined
    const expectedSize = isRecord(item) ? normalizeSkinAssetExpectedSize(item.size || item.expectedSize) : undefined
    if (isRecord(item) && (item.sha256 || item.expectedSha256 || item.integrity) && !expectedSha256) {
      warnings.push(`asset ${normalizedSource} sha256 ignored; expected 64 hex characters`)
    }
    entries.push({
      source: normalizedSource,
      target: target || basename(normalizedSource),
      role: isRecord(item) ? normalizeSkinAssetRole(item.role) : 'other',
      expectedSize,
      expectedSha256
    })
  }

  return entries
}

async function hashFileSha256(filePath: string): Promise<string> {
  return createHash('sha256').update(await readFile(filePath)).digest('hex')
}

function getSkinAssetIntegrityStatus(
  entry: SkinAssetEntry,
  actualSize: number,
  sha256: string
): SkinAssetFile['integrity'] {
  const expectedSizeMatches = entry.expectedSize === undefined || entry.expectedSize === actualSize
  const expectedHashMatches = entry.expectedSha256 === undefined || entry.expectedSha256 === sha256

  if (!expectedSizeMatches || !expectedHashMatches) {
    return 'mismatch'
  }
  if (entry.expectedSize !== undefined || entry.expectedSha256 !== undefined) {
    return 'verified'
  }
  return 'unchecked'
}

function getSkinAssetPackageIntegrityStatus(files: SkinAssetFile[]): SkinAssetPackage['integrityStatus'] {
  if (files.some((file) => file.integrity === 'missing')) {
    return 'incomplete'
  }
  if (files.some((file) => file.integrity === 'mismatch')) {
    return 'mismatch'
  }
  if (files.length > 0 && files.every((file) => file.integrity === 'verified')) {
    return 'verified'
  }
  return 'unchecked'
}

async function copySkinAssetPackage(
  rawManifest: unknown,
  skin: SkinManifest,
  manifestDir: string,
  warnings: string[]
): Promise<SkinManifest> {
  const rawAssets = isRecord(rawManifest) ? rawManifest.assets : undefined
  const entries = collectSkinAssetEntries(rawAssets, warnings)
  const storedPackage = normalizeStoredSkinAssetPackage(isRecord(rawManifest) ? rawManifest.assetPackage : undefined)

  if (entries.length === 0) {
    if (skin.legalStatus === 'licensed-assets-required' && !storedPackage) {
      warnings.push('licensed assets required but no assets were declared')
      return {
        ...skin,
        assetPackage: {
          status: 'missing',
          integrityStatus: 'incomplete',
          files: []
        }
      }
    }
    return storedPackage ? { ...skin, assetPackage: storedPackage } : skin
  }

  const targetDir = getSkinAssetsPath(skin.id)
  await rm(targetDir, { recursive: true, force: true })
  await mkdir(targetDir, { recursive: true })

  const files: SkinAssetFile[] = []
  for (const entry of entries) {
    const sourcePath = join(manifestDir, entry.source)
    const targetPath = join(targetDir, entry.target)
    try {
      const sourceStat = await stat(sourcePath)
      if (!sourceStat.isFile()) {
        warnings.push(`asset ${entry.source} ignored; not a file`)
        files.push({
          role: entry.role,
          sourceName: entry.source,
          targetName: entry.target,
          expectedSize: entry.expectedSize,
          expectedSha256: entry.expectedSha256,
          integrity: 'missing'
        })
        continue
      }

      const sha256 = await hashFileSha256(sourcePath)
      const integrity = getSkinAssetIntegrityStatus(entry, sourceStat.size, sha256)
      if (integrity === 'mismatch') {
        warnings.push(`asset ${entry.source} integrity mismatch; copied but marked for review`)
      }
      await mkdir(dirname(targetPath), { recursive: true })
      await copyFile(sourcePath, targetPath)
      files.push({
        role: entry.role,
        sourceName: entry.source,
        targetName: entry.target,
        installedPath: targetPath,
        size: sourceStat.size,
        expectedSize: entry.expectedSize,
        sha256,
        expectedSha256: entry.expectedSha256,
        integrity
      })
    } catch {
      warnings.push(`asset ${entry.source} missing; package copied partially`)
      files.push({
        role: entry.role,
        sourceName: entry.source,
        targetName: entry.target,
        expectedSize: entry.expectedSize,
        expectedSha256: entry.expectedSha256,
        integrity: 'missing'
      })
    }
  }

  const copiedCount = files.filter((file) => file.installedPath).length
  const status = copiedCount === files.length ? 'installed' : copiedCount > 0 ? 'partial' : 'missing'
  return {
    ...skin,
    assetPackage: {
      status,
      integrityStatus: getSkinAssetPackageIntegrityStatus(files),
      copiedAt: Date.now(),
      files
    }
  }
}

function normalizeImportedSkinManifest(value: unknown): SkinImportResult {
  if (!isRecord(value) || value.manifestVersion !== 1) {
    return { ok: false, error: 'Skin manifest must be a JSON object with manifestVersion: 1' }
  }

  const warnings: string[] = []
  const baseSkin = getSkinManifest(value.baseSkin)
  if (!SKINS.some((skin) => skin.id === value.baseSkin || skin.cssClass === value.baseSkin)) {
    warnings.push(`baseSkin not recognized; inherited ${baseSkin.name}`)
  }

  const id = sanitizeUserSkinId(value.id || value.name || value.sourceName)
  if (typeof value.id !== 'string' || sanitizeUserSkinId(value.id) !== id) {
    warnings.push(`skin id normalized to ${id}`)
  }

  const windows = isRecord(value.windows) ? value.windows : {}
  if (!isRecord(value.windows)) {
    warnings.push('windows section missing; inherited bundled geometry')
  }

  const density = isRecord(value.density) ? value.density : {}
  if (!isRecord(value.density)) {
    warnings.push('density section missing; inherited bundled density')
  }

  const titlebarHeight = Number(density.titlebarHeight)
  const trackRowHeight = Number(density.trackRowHeight)
  const lyricLineHeight = Number(density.lyricLineHeight)
  const cssClass = getBuiltInSkinCssClass(value.cssClass || value.baseSkin)
  if (typeof value.cssClass === 'string' && value.cssClass !== cssClass) {
    warnings.push(`cssClass must inherit a bundled skin; using ${cssClass}`)
  }
  if (typeof value.accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.accent.trim())) {
    warnings.push(`accent missing or invalid; inherited ${baseSkin.accent}`)
  }
  if (value.legalStatus === 'licensed-assets-required') {
    warnings.push('licensed asset flag noted; declared assets are copied from the manifest folder')
  } else if (value.legalStatus && value.legalStatus !== 'original-inspired') {
    warnings.push('legalStatus not recognized; saved as original-inspired')
  }

  const normalizeDensityValue = (key: 'titlebarHeight' | 'trackRowHeight' | 'lyricLineHeight', raw: number, min: number, max: number) => {
    const fallback = baseSkin.density[key]
    if (!Number.isFinite(raw)) {
      warnings.push(`density.${key} missing or invalid; inherited ${fallback}`)
      return fallback
    }

    const normalized = Math.min(Math.max(Math.round(raw), min), max)
    if (Math.round(raw) !== normalized) {
      warnings.push(`density.${key} adjusted to ${normalized}`)
    }
    return normalized
  }

  return {
    ok: true,
    summary: `Imported ${id} as ${typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 80) : 'Imported Skin'}`,
    warnings,
    skin: {
      manifestVersion: 1,
      id,
      name: typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 80) : 'Imported Skin',
      sourceName:
        typeof value.sourceName === 'string' && value.sourceName.trim()
          ? value.sourceName.trim().slice(0, 120)
          : 'Imported manifest',
      cssClass,
      accent:
        typeof value.accent === 'string' && /^#[0-9a-f]{6}$/i.test(value.accent.trim())
          ? value.accent.trim()
          : baseSkin.accent,
      legalStatus: value.legalStatus === 'licensed-assets-required' ? 'licensed-assets-required' : 'original-inspired',
      visualTarget:
        typeof value.visualTarget === 'string' && value.visualTarget.trim()
          ? value.visualTarget.trim().slice(0, 240)
          : baseSkin.visualTarget,
      assetPackage: normalizeStoredSkinAssetPackage(value.assetPackage),
      isUser: true,
      windows: {
        main: normalizeSkinGeometry(windows.main, baseSkin.windows.main, 'main', warnings),
        playlist: normalizeSkinGeometry(windows.playlist, baseSkin.windows.playlist, 'playlist', warnings),
        lyrics: normalizeSkinGeometry(windows.lyrics, baseSkin.windows.lyrics, 'lyrics', warnings),
        equalizer: normalizeSkinGeometry(windows.equalizer, baseSkin.windows.equalizer, 'equalizer', warnings)
      },
      density: {
        titlebarHeight: normalizeDensityValue('titlebarHeight', titlebarHeight, 18, 34),
        trackRowHeight: normalizeDensityValue('trackRowHeight', trackRowHeight, 16, 34),
        lyricLineHeight: normalizeDensityValue('lyricLineHeight', lyricLineHeight, 14, 34)
      }
    }
  }
}

function loadInstalledSkinsSync(): SkinManifest[] {
  try {
    const parsed = JSON.parse(readFileSync(getSkinsPath(), 'utf8')) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }

    return parsed
      .map((item) => normalizeImportedSkinManifest(item))
      .filter((result): result is { ok: true; skin: SkinManifest } => Boolean(result.ok && result.skin))
      .map((result) => result.skin)
  } catch {
    return []
  }
}

async function saveInstalledSkins(skins: SkinManifest[]): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(getSkinsPath(), JSON.stringify(skins, null, 2), 'utf8')
}

function listSkinManifests(): SkinManifest[] {
  const installed = loadInstalledSkinsSync()
  const builtInIds = new Set(SKINS.map((skin) => skin.id))
  return [...SKINS, ...installed.filter((skin) => !builtInIds.has(skin.id)).map(withSkinAssetUrls)]
}

function withSkinAssetUrls(skin: SkinManifest): SkinManifest {
  if (!skin.assetPackage?.files.length) {
    return skin
  }

  return {
    ...skin,
    assetPackage: {
      ...skin.assetPackage,
      files: skin.assetPackage.files.map((file) => ({
        ...file,
        url: file.installedPath ? createLocalMediaUrl(file.installedPath) : undefined
      }))
    }
  }
}

function getAvailableSkinManifest(skin: unknown): SkinManifest {
  return listSkinManifests().find((item) => item.id === skin) || getSkinManifest(skin)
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

function sanitizeLayoutPresetName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback
  }

  return value.replace(/\s+/g, ' ').trim().slice(0, 48) || fallback
}

function createUniqueLayoutPresetName(value: unknown, fallback: string, reservedNames: Set<string>): string {
  const baseName = sanitizeLayoutPresetName(value, fallback)
  let candidate = baseName
  let index = 2

  while (reservedNames.has(candidate)) {
    const suffix = ` ${index}`
    candidate = `${baseName.slice(0, Math.max(1, 48 - suffix.length))}${suffix}`
    index += 1
  }

  reservedNames.add(candidate)
  return candidate
}

function createLayoutPresetId(): string {
  return `layout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function normalizeClassicWindowBounds(value: unknown): ClassicWindowBounds | null {
  if (!isValidBounds(value)) {
    return null
  }

  return {
    x: Math.round(value.x),
    y: Math.round(value.y),
    width: Math.round(value.width),
    height: Math.round(value.height),
    isMaximized: Boolean(value.isMaximized)
  }
}

function normalizeClassicLayoutPreset(value: unknown): ClassicLayoutPreset | null {
  if (!isRecord(value) || typeof value.id !== 'string') {
    return null
  }

  const boundsRecord = isRecord(value.bounds) ? value.bounds : {}
  const bounds = {} as Record<ClassicWindowRole, ClassicWindowBounds>
  for (const role of CLASSIC_LAYOUT_ROLES) {
    const roleBounds = normalizeClassicWindowBounds(boundsRecord[role])
    if (!roleBounds) {
      return null
    }
    bounds[role] = roleBounds
  }

  const createdAt = Number(value.createdAt)
  const updatedAt = Number(value.updatedAt)
  const displayWorkArea = isRecord(value.display) ? normalizeClassicWindowBounds(value.display.workArea) : null
  const display = isRecord(value.display)
    ? {
        id: Number.isFinite(Number(value.display.id)) ? Number(value.display.id) : undefined,
        label: typeof value.display.label === 'string' ? value.display.label : undefined,
        scaleFactor: Number.isFinite(Number(value.display.scaleFactor)) ? Number(value.display.scaleFactor) : undefined,
        workArea: displayWorkArea ?? undefined
      }
    : undefined

  return {
    id: value.id,
    name: sanitizeLayoutPresetName(value.name, '未命名布局'),
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    skinId: isSkinId(value.skinId) ? value.skinId : 'myth-purple',
    display,
    bounds
  }
}

function collectLayoutPresetImportCandidates(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value
  }

  if (!isRecord(value)) {
    return []
  }

  if (Array.isArray(value.presets)) {
    return value.presets
  }

  if (isRecord(value.preset)) {
    return [value.preset]
  }

  return [value]
}

function normalizeImportedLayoutPreset(
  value: unknown,
  fallbackName: string,
  reservedNames: Set<string>
): ClassicLayoutPreset | null {
  if (!isRecord(value)) {
    return null
  }

  const normalized = normalizeClassicLayoutPreset({
    ...value,
    id: typeof value.id === 'string' ? value.id : createLayoutPresetId()
  })
  if (!normalized) {
    return null
  }

  const now = Date.now()
  return {
    ...normalized,
    id: createLayoutPresetId(),
    name: createUniqueLayoutPresetName(normalized.name, fallbackName, reservedNames),
    createdAt: now,
    updatedAt: now
  }
}

function loadLayoutPresetsSync(): ClassicLayoutPreset[] {
  try {
    const parsed = JSON.parse(readFileSync(getLayoutPresetsPath(), 'utf8')) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }

    return parsed
      .map(normalizeClassicLayoutPreset)
      .filter((preset): preset is ClassicLayoutPreset => Boolean(preset))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_LAYOUT_PRESETS)
  } catch {
    return []
  }
}

async function saveLayoutPresets(presets: ClassicLayoutPreset[]): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(getLayoutPresetsPath(), JSON.stringify(presets.slice(0, MAX_LAYOUT_PRESETS), null, 2), 'utf8')
}

async function importLayoutPresets(parentWindow?: BrowserWindow | null): Promise<LayoutPresetTransferResult> {
  const result = parentWindow
    ? await dialog.showOpenDialog(parentWindow, {
        title: 'Import Qian Neo layout presets',
        properties: ['openFile'],
        filters: [
          {
            name: 'Qian Neo Layout Presets',
            extensions: ['json']
          }
        ]
      })
    : await dialog.showOpenDialog({
        title: 'Import Qian Neo layout presets',
        properties: ['openFile'],
        filters: [
          {
            name: 'Qian Neo Layout Presets',
            extensions: ['json']
          }
        ]
      })

  if (result.canceled || result.filePaths.length === 0) {
    return { ok: false }
  }

  try {
    const parsed = JSON.parse(await readFile(result.filePaths[0], 'utf8')) as unknown
    const existingPresets = loadLayoutPresetsSync()
    const reservedNames = new Set(existingPresets.map((preset) => preset.name))
    const imported = collectLayoutPresetImportCandidates(parsed)
      .map((candidate, index) => normalizeImportedLayoutPreset(candidate, `导入布局 ${index + 1}`, reservedNames))
      .filter((preset): preset is ClassicLayoutPreset => Boolean(preset))

    if (imported.length === 0) {
      return { ok: false, error: 'No valid layout presets found' }
    }

    const savedImports = imported.slice(0, MAX_LAYOUT_PRESETS)
    await saveLayoutPresets([...savedImports, ...existingPresets])

    return {
      ok: true,
      presets: savedImports,
      summary:
        savedImports.length === imported.length
          ? `Imported ${savedImports.length} layout preset${savedImports.length === 1 ? '' : 's'}`
          : `Imported ${savedImports.length} of ${imported.length} layout presets`
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Layout preset import failed'
    }
  }
}

async function exportLayoutPreset(presetId: unknown, parentWindow?: BrowserWindow | null): Promise<LayoutPresetTransferResult> {
  if (typeof presetId !== 'string') {
    return { ok: false, error: 'No layout preset selected' }
  }

  const preset = loadLayoutPresetsSync().find((item) => item.id === presetId)
  if (!preset) {
    return { ok: false, error: 'Layout preset not found' }
  }

  const saveOptions = {
    title: 'Export Qian Neo layout preset',
    defaultPath: `${sanitizeFileName(preset.name || 'Qian Neo Layout')}.qian-layout.json`,
    filters: [
      {
        name: 'Qian Neo Layout Preset',
        extensions: ['json']
      }
    ]
  }
  const result = parentWindow ? await dialog.showSaveDialog(parentWindow, saveOptions) : await dialog.showSaveDialog(saveOptions)

  if (result.canceled || !result.filePath) {
    return { ok: false }
  }

  const payload = {
    manifestVersion: 1,
    type: LAYOUT_PRESET_BUNDLE_TYPE,
    exportedAt: Date.now(),
    presets: [preset]
  }

  try {
    await writeFile(result.filePath, JSON.stringify(payload, null, 2), 'utf8')
    return { ok: true, presets: [preset], summary: `Exported ${preset.name}` }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Layout preset export failed'
    }
  }
}

function getRoleFallbackBounds(role: ClassicWindowRole): ClassicWindowBounds {
  const savedBounds = loadWindowLayout()[role]
  if (savedBounds) {
    return savedBounds
  }

  const defaults = getClassicDefaultWindowOptions(role)
  const config = getRoleConfig(role)
  return {
    x: defaults.x ?? 0,
    y: defaults.y ?? 0,
    width: defaults.width ?? config?.width ?? 320,
    height: defaults.height ?? config?.height ?? 180
  }
}

function captureClassicLayoutBounds(): Record<ClassicWindowRole, ClassicWindowBounds> {
  const bounds = {} as Record<ClassicWindowRole, ClassicWindowBounds>

  for (const role of CLASSIC_LAYOUT_ROLES) {
    const targetWindow = getWindowByRole(role)
    if (targetWindow && !targetWindow.isDestroyed()) {
      const windowBounds = targetWindow.getBounds()
      bounds[role] = {
        x: windowBounds.x,
        y: windowBounds.y,
        width: windowBounds.width,
        height: windowBounds.height,
        isMaximized: targetWindow.isMaximized()
      }
      continue
    }

    bounds[role] = getRoleFallbackBounds(role)
  }

  return bounds
}

function captureClassicLayoutDisplay(bounds: Record<ClassicWindowRole, ClassicWindowBounds>) {
  const mainBounds = bounds.main
  const display = screen.getDisplayMatching({
    x: mainBounds.x,
    y: mainBounds.y,
    width: mainBounds.width,
    height: mainBounds.height
  })

  return {
    id: display.id,
    label: display.label || `Display ${display.id}`,
    scaleFactor: display.scaleFactor,
    workArea: {
      x: display.workArea.x,
      y: display.workArea.y,
      width: display.workArea.width,
      height: display.workArea.height,
      isMaximized: false
    }
  }
}

async function saveCurrentLayoutPreset(name: unknown): Promise<ClassicLayoutPreset> {
  const presets = loadLayoutPresetsSync()
  const now = Date.now()
  const bounds = captureClassicLayoutBounds()
  const preset: ClassicLayoutPreset = {
    id: createLayoutPresetId(),
    name: sanitizeLayoutPresetName(name, `布局 ${presets.length + 1}`),
    createdAt: now,
    updatedAt: now,
    skinId: getActiveSkinId(),
    display: captureClassicLayoutDisplay(bounds),
    bounds
  }

  await saveLayoutPresets([preset, ...presets].slice(0, MAX_LAYOUT_PRESETS))
  return preset
}

async function renameLayoutPreset(presetId: unknown, name: unknown): Promise<ClassicLayoutPreset | null> {
  if (typeof presetId !== 'string') {
    return null
  }

  const presets = loadLayoutPresetsSync()
  const target = presets.find((preset) => preset.id === presetId)
  if (!target) {
    return null
  }

  const reservedNames = new Set(presets.filter((preset) => preset.id !== presetId).map((preset) => preset.name))
  const renamed: ClassicLayoutPreset = {
    ...target,
    name: createUniqueLayoutPresetName(name, target.name, reservedNames),
    updatedAt: Date.now()
  }

  await saveLayoutPresets([renamed, ...presets.filter((preset) => preset.id !== presetId)])
  return renamed
}

async function overwriteLayoutPreset(presetId: unknown): Promise<ClassicLayoutPreset | null> {
  if (typeof presetId !== 'string') {
    return null
  }

  const presets = loadLayoutPresetsSync()
  const target = presets.find((preset) => preset.id === presetId)
  if (!target) {
    return null
  }

  const bounds = captureClassicLayoutBounds()
  const overwritten: ClassicLayoutPreset = {
    ...target,
    updatedAt: Date.now(),
    skinId: getActiveSkinId(),
    display: captureClassicLayoutDisplay(bounds),
    bounds
  }

  await saveLayoutPresets([overwritten, ...presets.filter((preset) => preset.id !== presetId)])
  return overwritten
}

function recoverClassicLayoutPresetBounds(
  bounds: Record<ClassicWindowRole, ClassicWindowBounds>
): Record<ClassicWindowRole, ClassicWindowBounds> {
  const entries = CLASSIC_LAYOUT_ROLES.map((role) => ({ role, bounds: bounds[role] })).filter((entry) => entry.bounds)
  if (entries.length === 0 || entries.every((entry) => isBoundsVisible(entry.bounds))) {
    return bounds
  }

  const minX = Math.min(...entries.map((entry) => entry.bounds.x))
  const minY = Math.min(...entries.map((entry) => entry.bounds.y))
  const maxX = Math.max(...entries.map((entry) => entry.bounds.x + entry.bounds.width))
  const maxY = Math.max(...entries.map((entry) => entry.bounds.y + entry.bounds.height))
  const layoutBounds = {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  }
  const workArea = screen.getDisplayMatching(layoutBounds).workArea
  const margin = 4
  const targetLeft = workArea.x + margin
  const targetTop = workArea.y + margin
  const targetRight = workArea.x + workArea.width - margin
  const targetBottom = workArea.y + workArea.height - margin
  let dx = 0
  let dy = 0

  if (layoutBounds.x < targetLeft || layoutBounds.width > workArea.width - margin * 2) {
    dx = targetLeft - layoutBounds.x
  } else if (layoutBounds.x + layoutBounds.width > targetRight) {
    dx = targetRight - (layoutBounds.x + layoutBounds.width)
  }

  if (layoutBounds.y < targetTop || layoutBounds.height > workArea.height - margin * 2) {
    dy = targetTop - layoutBounds.y
  } else if (layoutBounds.y + layoutBounds.height > targetBottom) {
    dy = targetBottom - (layoutBounds.y + layoutBounds.height)
  }

  if (dx === 0 && dy === 0) {
    return bounds
  }

  const recovered = {} as Record<ClassicWindowRole, ClassicWindowBounds>
  for (const role of CLASSIC_LAYOUT_ROLES) {
    const roleBounds = bounds[role]
    recovered[role] = {
      ...roleBounds,
      x: Math.round(roleBounds.x + dx),
      y: Math.round(roleBounds.y + dy)
    }
  }

  return recovered
}

function applyClassicLayoutPreset(presetId: unknown): boolean {
  if (typeof presetId !== 'string') {
    return false
  }

  const preset = loadLayoutPresetsSync().find((item) => item.id === presetId)
  if (!preset) {
    return false
  }

  clearClassicDragSession()
  for (const timer of layoutSaveTimers.values()) {
    clearTimeout(timer)
  }
  layoutSaveTimers.clear()

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
  } else {
    mainWindow.show()
  }
  createDefaultPanelWindows()

  windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
  const recoveredBounds = recoverClassicLayoutPresetBounds(preset.bounds)
  for (const role of CLASSIC_LAYOUT_ROLES) {
    const targetWindow = getWindowByRole(role)
    const presetBounds = recoveredBounds[role]
    if (!targetWindow || !presetBounds) {
      continue
    }

    const nextBounds = normalizeSavedBounds(role, presetBounds)
    if (targetWindow.isMaximized()) {
      targetWindow.unmaximize()
    }
    targetWindow.show()
    targetWindow.setBounds(nextBounds, false)
    if (role === 'main' && presetBounds.isMaximized) {
      targetWindow.maximize()
    }
    persistWindowLayout(targetWindow)
  }

  saveWindowLayout()
  return true
}

async function deleteLayoutPreset(presetId: unknown): Promise<boolean> {
  if (typeof presetId !== 'string') {
    return false
  }

  const presets = loadLayoutPresetsSync()
  const next = presets.filter((preset) => preset.id !== presetId)
  if (next.length === presets.length) {
    return false
  }

  await saveLayoutPresets(next)
  return true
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
  const mainConfig = getRoleConfig('main')
  const playlistConfig = getRoleConfig('panel-playlist')
  const lyricsConfig = getRoleConfig('panel-lyrics')
  const equalizerConfig = getRoleConfig('panel-equalizer')
  if (!mainConfig || !playlistConfig || !lyricsConfig || !equalizerConfig) {
    return {}
  }

  const totalWidth = mainConfig.width + CLASSIC_WINDOW_GAP + playlistConfig.width
  const totalHeight =
    mainConfig.height +
    CLASSIC_WINDOW_GAP +
    lyricsConfig.height +
    CLASSIC_WINDOW_GAP +
    equalizerConfig.height
  const originX = Math.max(workArea.x + 16, Math.min(workArea.x + 48, workArea.x + workArea.width - totalWidth - 16))
  const originY = Math.max(workArea.y + 16, Math.min(workArea.y + 48, workArea.y + workArea.height - totalHeight - 16))
  const playlistX = originX + mainConfig.width + CLASSIC_WINDOW_GAP
  const lyricsY = originY + mainConfig.height + CLASSIC_WINDOW_GAP
  const equalizerY = lyricsY + lyricsConfig.height + CLASSIC_WINDOW_GAP

  switch (role) {
    case 'main':
      return { x: originX, y: originY, width: mainConfig.width, height: mainConfig.height }
    case 'panel-playlist':
      return {
        x: playlistX,
        y: originY,
        width: playlistConfig.width,
        height: playlistConfig.height
      }
    case 'panel-lyrics':
      return {
        x: originX,
        y: lyricsY,
        width: lyricsConfig.width,
        height: lyricsConfig.height
      }
    case 'panel-equalizer':
      return {
        x: originX,
        y: equalizerY,
        width: equalizerConfig.width,
        height: equalizerConfig.height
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

function getWindowByRole(role: WindowRole): BrowserWindow | null {
  if (role === 'main') {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  }

  if (role === 'desktop-lyrics') {
    return desktopLyricsWindow && !desktopLyricsWindow.isDestroyed() ? desktopLyricsWindow : null
  }

  const panelMatch = role.match(/^panel-(playlist|lyrics|equalizer)$/)
  if (!panelMatch) {
    return null
  }

  const panelWindow = panelWindows.get(panelMatch[1] as PanelWindowKind)
  return panelWindow && !panelWindow.isDestroyed() ? panelWindow : null
}

function resetClassicWindowLayout(): boolean {
  clearClassicDragSession()
  for (const timer of layoutSaveTimers.values()) {
    clearTimeout(timer)
  }
  layoutSaveTimers.clear()
  windowLayoutCache = { layoutVersion: CLASSIC_LAYOUT_VERSION }
  saveWindowLayout()

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return true
  }

  mainWindow.show()
  createDefaultPanelWindows()

  const roles: WindowRole[] = ['main', 'panel-playlist', 'panel-lyrics', 'panel-equalizer']
  for (const role of roles) {
    const targetWindow = getWindowByRole(role)
    const bounds = getClassicDefaultWindowOptions(role)
    if (!targetWindow || !bounds.width || !bounds.height) {
      continue
    }

    if (targetWindow.isMaximized()) {
      targetWindow.unmaximize()
    }
    targetWindow.show()
    targetWindow.setBounds(bounds, false)
    persistWindowLayout(targetWindow)
  }

  return true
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

  window.on('move', schedulePersist)
  window.on('resize', schedulePersist)
  window.on('maximize', schedulePersist)
  window.on('unmaximize', schedulePersist)
  window.on('close', persist)

  const savedBounds = loadWindowLayout()[role]
  if (savedBounds?.isMaximized) {
    window.once('ready-to-show', () => window.maximize())
  }
}

function isClassicWindowRole(value: unknown): value is ClassicWindowRole {
  return typeof value === 'string' && CLASSIC_LAYOUT_ROLES.includes(value as ClassicWindowRole)
}

function normalizeClassicDragPointer(value: unknown): ClassicDragPointer | null {
  if (!isRecord(value)) {
    return null
  }

  const screenX = Number(value.screenX)
  const screenY = Number(value.screenY)
  if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) {
    return null
  }

  return {
    screenX: Math.round(screenX),
    screenY: Math.round(screenY)
  }
}

function cloneBounds(bounds: Electron.Rectangle): Electron.Rectangle {
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height)
  }
}

function moveBounds(bounds: Electron.Rectangle, deltaX: number, deltaY: number): Electron.Rectangle {
  return {
    ...bounds,
    x: Math.round(bounds.x + deltaX),
    y: Math.round(bounds.y + deltaY)
  }
}

function getBoundsUnion(boundsList: Electron.Rectangle[]): Electron.Rectangle | null {
  if (boundsList.length === 0) {
    return null
  }

  const minX = Math.min(...boundsList.map((bounds) => bounds.x))
  const minY = Math.min(...boundsList.map((bounds) => bounds.y))
  const maxX = Math.max(...boundsList.map((bounds) => bounds.x + bounds.width))
  const maxY = Math.max(...boundsList.map((bounds) => bounds.y + bounds.height))
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY
  }
}

function getVisibleClassicWindowEntries(): ClassicWindowEntry[] {
  return CLASSIC_LAYOUT_ROLES.flatMap((role) => {
    const window = getWindowByRole(role)
    if (!window || window.isDestroyed() || !window.isVisible() || window.isMaximized()) {
      return []
    }

    return [{ role, window, bounds: cloneBounds(window.getBounds()) }]
  })
}

function getClassicRoleRank(role: ClassicDockSourceRole | ClassicDockTargetRole): number {
  if (role === 'group') return -1
  if (role === 'screen') return CLASSIC_LAYOUT_ROLES.length
  const index = CLASSIC_LAYOUT_ROLES.indexOf(role)
  return index >= 0 ? index : CLASSIC_LAYOUT_ROLES.length + 1
}

function getDockAxis(edge: ClassicDockEdge): ClassicDockAxis {
  return edge === 'left' || edge === 'right' ? 'x' : 'y'
}

function getDockEdgeCoordinate(bounds: Electron.Rectangle, edge: ClassicDockEdge): number {
  switch (edge) {
    case 'left':
      return bounds.x
    case 'right':
      return bounds.x + bounds.width
    case 'top':
      return bounds.y
    case 'bottom':
      return bounds.y + bounds.height
  }
}

function getAxisOverlap(a: Electron.Rectangle, b: Electron.Rectangle, axis: ClassicDockAxis): number {
  if (axis === 'x') {
    const top = Math.max(a.y, b.y)
    const bottom = Math.min(a.y + a.height, b.y + b.height)
    return Math.max(0, bottom - top)
  }

  const left = Math.max(a.x, b.x)
  const right = Math.min(a.x + a.width, b.x + b.width)
  return Math.max(0, right - left)
}

function getRequiredDockOverlap(a: Electron.Rectangle, b: Electron.Rectangle, axis: ClassicDockAxis): number {
  const shorterSize = axis === 'x' ? Math.min(a.height, b.height) : Math.min(a.width, b.width)
  return Math.max(1, Math.min(CLASSIC_DOCK_MIN_OVERLAP, Math.round(shorterSize * CLASSIC_DOCK_MIN_OVERLAP_RATIO)))
}

function hasRequiredDockOverlap(a: Electron.Rectangle, b: Electron.Rectangle, axis: ClassicDockAxis): boolean {
  return getAxisOverlap(a, b, axis) >= getRequiredDockOverlap(a, b, axis)
}

function getPrimaryDockDelta(
  sourceBounds: Electron.Rectangle,
  targetBounds: Electron.Rectangle,
  sourceEdge: ClassicDockEdge,
  targetEdge: ClassicDockEdge
): { deltaX: number; deltaY: number } {
  const axis = getDockAxis(sourceEdge)
  const targetCoordinate = getDockEdgeCoordinate(targetBounds, targetEdge)

  if (axis === 'x') {
    if (sourceEdge === 'left') {
      return {
        deltaX: targetCoordinate + (targetEdge === 'right' ? CLASSIC_DOCK_GAP : 0) - sourceBounds.x,
        deltaY: 0
      }
    }

    return {
      deltaX:
        targetCoordinate -
        sourceBounds.width -
        (targetEdge === 'left' ? CLASSIC_DOCK_GAP : 0) -
        sourceBounds.x,
      deltaY: 0
    }
  }

  if (sourceEdge === 'top') {
    return {
      deltaX: 0,
      deltaY: targetCoordinate + (targetEdge === 'bottom' ? CLASSIC_DOCK_GAP : 0) - sourceBounds.y
    }
  }

  return {
    deltaX: 0,
    deltaY:
      targetCoordinate -
      sourceBounds.height -
      (targetEdge === 'top' ? CLASSIC_DOCK_GAP : 0) -
      sourceBounds.y
  }
}

function getBestDockAlignment(
  sourceBounds: Electron.Rectangle,
  targetBounds: Electron.Rectangle,
  axis: ClassicDockAxis
): Pick<ClassicDockRelationship, 'alignSourceEdge' | 'alignTargetEdge'> & {
  alignDeltaX: number
  alignDeltaY: number
  alignDistance: number
} {
  const alignments =
    axis === 'x'
      ? [
          {
            alignSourceEdge: 'top' as const,
            alignTargetEdge: 'top' as const,
            alignDeltaX: 0,
            alignDeltaY: targetBounds.y - sourceBounds.y
          },
          {
            alignSourceEdge: 'bottom' as const,
            alignTargetEdge: 'bottom' as const,
            alignDeltaX: 0,
            alignDeltaY: targetBounds.y + targetBounds.height - (sourceBounds.y + sourceBounds.height)
          }
        ]
      : [
          {
            alignSourceEdge: 'left' as const,
            alignTargetEdge: 'left' as const,
            alignDeltaX: targetBounds.x - sourceBounds.x,
            alignDeltaY: 0
          },
          {
            alignSourceEdge: 'right' as const,
            alignTargetEdge: 'right' as const,
            alignDeltaX: targetBounds.x + targetBounds.width - (sourceBounds.x + sourceBounds.width),
            alignDeltaY: 0
          }
        ]
  const best = alignments
    .slice()
    .sort((a, b) => Math.hypot(a.alignDeltaX, a.alignDeltaY) - Math.hypot(b.alignDeltaX, b.alignDeltaY))[0]
  const alignDistance = Math.hypot(best.alignDeltaX, best.alignDeltaY)

  if (alignDistance > CLASSIC_DOCK_ALIGN_DISTANCE) {
    return {
      alignDeltaX: 0,
      alignDeltaY: 0,
      alignDistance
    }
  }

  return {
    alignSourceEdge: best.alignSourceEdge,
    alignTargetEdge: best.alignTargetEdge,
    alignDeltaX: best.alignDeltaX,
    alignDeltaY: best.alignDeltaY,
    alignDistance
  }
}

function createDockCandidate(
  sourceRole: ClassicDockSourceRole,
  sourceBounds: Electron.Rectangle,
  targetRole: ClassicDockTargetRole,
  targetBounds: Electron.Rectangle,
  sourceEdge: ClassicDockEdge,
  targetEdge: ClassicDockEdge,
  maxDistance = CLASSIC_DOCK_ENTER_DISTANCE
): ClassicDockCandidate | null {
  const axis = getDockAxis(sourceEdge)
  if (axis !== getDockAxis(targetEdge)) {
    return null
  }
  if (targetRole !== 'screen' && !hasRequiredDockOverlap(sourceBounds, targetBounds, axis)) {
    return null
  }

  const primaryDelta = getPrimaryDockDelta(sourceBounds, targetBounds, sourceEdge, targetEdge)
  const edgeDistance = Math.hypot(primaryDelta.deltaX, primaryDelta.deltaY)
  if (edgeDistance > maxDistance) {
    return null
  }

  const alignedSource = moveBounds(sourceBounds, primaryDelta.deltaX, primaryDelta.deltaY)
  const alignment =
    targetRole === 'screen'
      ? { alignDeltaX: 0, alignDeltaY: 0, alignDistance: Number.MAX_SAFE_INTEGER }
      : getBestDockAlignment(alignedSource, targetBounds, axis)

  return {
    sourceRole,
    targetRole,
    sourceEdge,
    targetEdge,
    axis,
    alignSourceEdge: alignment.alignSourceEdge,
    alignTargetEdge: alignment.alignTargetEdge,
    deltaX: primaryDelta.deltaX + alignment.alignDeltaX,
    deltaY: primaryDelta.deltaY + alignment.alignDeltaY,
    edgeDistance,
    alignDistance: alignment.alignDistance,
    targetRank: getClassicRoleRank(targetRole),
    sourceRank: getClassicRoleRank(sourceRole)
  }
}

function compareDockCandidates(a: ClassicDockCandidate, b: ClassicDockCandidate): number {
  const targetTypeRankA = a.targetRole === 'screen' ? 1 : 0
  const targetTypeRankB = b.targetRole === 'screen' ? 1 : 0
  return (
    targetTypeRankA - targetTypeRankB ||
    a.edgeDistance - b.edgeDistance ||
    a.alignDistance - b.alignDistance ||
    a.targetRank - b.targetRank ||
    a.sourceRank - b.sourceRank
  )
}

function relationshipFromCandidate(candidate: ClassicDockCandidate): ClassicDockRelationship {
  return {
    sourceRole: candidate.sourceRole,
    targetRole: candidate.targetRole,
    sourceEdge: candidate.sourceEdge,
    targetEdge: candidate.targetEdge,
    axis: candidate.axis,
    alignSourceEdge: candidate.alignSourceEdge,
    alignTargetEdge: candidate.alignTargetEdge
  }
}

function createDockCandidateFromRelationship(
  relationship: ClassicDockRelationship,
  sourceBounds: Electron.Rectangle,
  targetBounds: Electron.Rectangle,
  maxDistance = Number.MAX_SAFE_INTEGER
): ClassicDockCandidate | null {
  const candidate = createDockCandidate(
    relationship.sourceRole,
    sourceBounds,
    relationship.targetRole,
    targetBounds,
    relationship.sourceEdge,
    relationship.targetEdge,
    maxDistance
  )
  if (!candidate) {
    return null
  }

  if (relationship.alignSourceEdge && relationship.alignTargetEdge) {
    const primaryDelta = getPrimaryDockDelta(
      sourceBounds,
      targetBounds,
      relationship.sourceEdge,
      relationship.targetEdge
    )
    const primaryAlignedSource = moveBounds(sourceBounds, primaryDelta.deltaX, primaryDelta.deltaY)
    const alignDelta =
      relationship.axis === 'x'
        ? {
            deltaX: 0,
            deltaY:
              getDockEdgeCoordinate(targetBounds, relationship.alignTargetEdge) -
              getDockEdgeCoordinate(primaryAlignedSource, relationship.alignSourceEdge)
          }
        : {
            deltaX:
              getDockEdgeCoordinate(targetBounds, relationship.alignTargetEdge) -
              getDockEdgeCoordinate(primaryAlignedSource, relationship.alignSourceEdge),
            deltaY: 0
          }
    return {
      ...candidate,
      alignSourceEdge: relationship.alignSourceEdge,
      alignTargetEdge: relationship.alignTargetEdge,
      deltaX: primaryDelta.deltaX + alignDelta.deltaX,
      deltaY: primaryDelta.deltaY + alignDelta.deltaY,
      alignDistance: Math.hypot(alignDelta.deltaX, alignDelta.deltaY)
    }
  }

  return {
    ...candidate,
    alignSourceEdge: undefined,
    alignTargetEdge: undefined,
    deltaX: candidate.axis === 'x' ? candidate.deltaX : 0,
    deltaY: candidate.axis === 'y' ? candidate.deltaY : 0,
    alignDistance: Number.MAX_SAFE_INTEGER
  }
}

function createWindowDockCandidates(
  sourceRole: ClassicWindowRole,
  sourceBounds: Electron.Rectangle,
  targetRole: ClassicWindowRole,
  targetBounds: Electron.Rectangle,
  maxDistance = CLASSIC_DOCK_ENTER_DISTANCE
): ClassicDockCandidate[] {
  return [
    createDockCandidate(sourceRole, sourceBounds, targetRole, targetBounds, 'left', 'right', maxDistance),
    createDockCandidate(sourceRole, sourceBounds, targetRole, targetBounds, 'right', 'left', maxDistance),
    createDockCandidate(sourceRole, sourceBounds, targetRole, targetBounds, 'top', 'bottom', maxDistance),
    createDockCandidate(sourceRole, sourceBounds, targetRole, targetBounds, 'bottom', 'top', maxDistance)
  ].filter((candidate): candidate is ClassicDockCandidate => Boolean(candidate))
}

function createScreenDockCandidates(
  sourceBounds: Electron.Rectangle,
  maxDistance = CLASSIC_DOCK_ENTER_DISTANCE
): ClassicDockCandidate[] {
  const workArea = screen.getDisplayMatching(sourceBounds).workArea
  return [
    createDockCandidate('group', sourceBounds, 'screen', workArea, 'left', 'left', maxDistance),
    createDockCandidate('group', sourceBounds, 'screen', workArea, 'right', 'right', maxDistance),
    createDockCandidate('group', sourceBounds, 'screen', workArea, 'top', 'top', maxDistance),
    createDockCandidate('group', sourceBounds, 'screen', workArea, 'bottom', 'bottom', maxDistance)
  ].filter((candidate): candidate is ClassicDockCandidate => Boolean(candidate))
}

function getBestDockCandidateBetweenWindows(
  sourceRole: ClassicWindowRole,
  sourceBounds: Electron.Rectangle,
  targetRole: ClassicWindowRole,
  targetBounds: Electron.Rectangle,
  maxDistance = CLASSIC_DOCK_ENTER_DISTANCE
): ClassicDockCandidate | null {
  return createWindowDockCandidates(sourceRole, sourceBounds, targetRole, targetBounds, maxDistance)
    .sort(compareDockCandidates)[0] ?? null
}

function getMainDockedComponent(entries: ClassicWindowEntry[]): {
  roles: ClassicWindowRole[]
  normalizedBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
} {
  const mainEntry = entries.find((entry) => entry.role === 'main')
  if (!mainEntry) {
    return { roles: [], normalizedBounds: {} }
  }

  const queue: ClassicWindowRole[] = ['main']
  const visited = new Set<ClassicWindowRole>(['main'])
  const normalizedBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>> = {
    main: cloneBounds(mainEntry.bounds)
  }

  while (queue.length > 0) {
    const currentRole = queue.pop() as ClassicWindowRole
    const currentBounds = normalizedBounds[currentRole]
    if (!currentBounds) {
      continue
    }

    for (const candidate of entries) {
      if (visited.has(candidate.role)) {
        continue
      }

      const dockCandidate = getBestDockCandidateBetweenWindows(
        candidate.role,
        candidate.bounds,
        currentRole,
        currentBounds,
        CLASSIC_DOCK_RELEASE_DISTANCE
      )
      if (!dockCandidate) {
        continue
      }

      visited.add(candidate.role)
      normalizedBounds[candidate.role] = moveBounds(candidate.bounds, dockCandidate.deltaX, dockCandidate.deltaY)
      queue.push(candidate.role)
    }
  }

  return {
    roles: [...visited],
    normalizedBounds
  }
}

function getInitialDockRelationshipForRole(
  role: ClassicWindowRole,
  entries: ClassicWindowEntry[]
): ClassicDockRelationship | null {
  const source = entries.find((entry) => entry.role === role)
  if (!source) {
    return null
  }

  const candidates = entries.flatMap((target) => {
    if (target.role === role) {
      return []
    }

    return createWindowDockCandidates(
      source.role,
      source.bounds,
      target.role,
      target.bounds,
      CLASSIC_DOCK_RELEASE_DISTANCE
    )
  })
  const best = candidates.sort(compareDockCandidates)[0]
  return best ? relationshipFromCandidate(best) : null
}

function getClassicDragFreeBounds(
  session: ClassicDragSession,
  pointer: ClassicDragPointer
): Partial<Record<ClassicWindowRole, Electron.Rectangle>> {
  const deltaX = pointer.screenX - session.pointerStart.screenX
  const deltaY = pointer.screenY - session.pointerStart.screenY
  const proposedBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>> = {}

  for (const role of session.movingRoles) {
    const startBounds = session.startBounds[role]
    if (startBounds) {
      proposedBounds[role] = moveBounds(startBounds, deltaX, deltaY)
    }
  }

  return proposedBounds
}

function getClassicStaticTargetEntries(session: ClassicDragSession): Array<{ role: ClassicWindowRole; bounds: Electron.Rectangle }> {
  const movingRoles = new Set(session.movingRoles)
  return CLASSIC_LAYOUT_ROLES.flatMap((role) => {
    if (movingRoles.has(role)) {
      return []
    }

    const bounds = session.allStartBounds[role]
    return bounds ? [{ role, bounds }] : []
  })
}

function getClassicMovingBoundsList(
  session: ClassicDragSession,
  boundsByRole: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
): Electron.Rectangle[] {
  return session.movingRoles.flatMap((role) => {
    const bounds = boundsByRole[role]
    return bounds ? [bounds] : []
  })
}

function applyDockCandidateToBounds(
  session: ClassicDragSession,
  boundsByRole: Partial<Record<ClassicWindowRole, Electron.Rectangle>>,
  candidate: ClassicDockCandidate
): Partial<Record<ClassicWindowRole, Electron.Rectangle>> {
  const nextBounds = { ...boundsByRole }
  for (const role of session.movingRoles) {
    const bounds = nextBounds[role]
    if (bounds) {
      nextBounds[role] = moveBounds(bounds, candidate.deltaX, candidate.deltaY)
    }
  }

  return nextBounds
}

function getSourceBoundsForDock(
  session: ClassicDragSession,
  boundsByRole: Partial<Record<ClassicWindowRole, Electron.Rectangle>>,
  sourceRole: ClassicDockSourceRole
): Electron.Rectangle | null {
  if (sourceRole === 'group') {
    return getBoundsUnion(getClassicMovingBoundsList(session, boundsByRole))
  }

  return boundsByRole[sourceRole] || null
}

function getTargetBoundsForDock(
  relationship: ClassicDockRelationship,
  sourceBounds: Electron.Rectangle,
  session: ClassicDragSession
): Electron.Rectangle | null {
  if (relationship.targetRole === 'screen') {
    return screen.getDisplayMatching(sourceBounds).workArea
  }

  return session.allStartBounds[relationship.targetRole] || null
}

function resolveActiveDockCandidate(
  session: ClassicDragSession,
  relationship: ClassicDockRelationship,
  freeBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
): ClassicDockCandidate | null {
  const sourceBounds = getSourceBoundsForDock(session, freeBounds, relationship.sourceRole)
  if (!sourceBounds) {
    return null
  }

  const targetBounds = getTargetBoundsForDock(relationship, sourceBounds, session)
  if (!targetBounds) {
    return null
  }

  return createDockCandidateFromRelationship(relationship, sourceBounds, targetBounds)
}

function maintainActiveClassicDocks(
  session: ClassicDragSession,
  freeBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
): {
  bounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
  activeDocks: ClassicDockRelationship[]
} | null {
  if (session.activeDocks.length === 0) {
    return null
  }

  let appliedBounds = { ...freeBounds }
  const activeDocks: ClassicDockRelationship[] = []
  for (const relationship of session.activeDocks) {
    const candidate = resolveActiveDockCandidate(session, relationship, freeBounds)
    if (!candidate) {
      continue
    }

    if (Math.max(Math.abs(candidate.deltaX), Math.abs(candidate.deltaY)) > CLASSIC_DOCK_RELEASE_DISTANCE) {
      continue
    }

    appliedBounds = applyDockCandidateToBounds(session, appliedBounds, candidate)
    activeDocks.push(relationship)
  }

  return activeDocks.length > 0 ? { bounds: appliedBounds, activeDocks } : null
}

function getClassicDockCandidate(
  session: ClassicDragSession,
  boundsByRole: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
): ClassicDockCandidate | null {
  const candidates: ClassicDockCandidate[] = []
  const targetEntries = getClassicStaticTargetEntries(session)

  for (const role of session.movingRoles) {
    const sourceBounds = boundsByRole[role]
    if (!sourceBounds) {
      continue
    }

    for (const target of targetEntries) {
      candidates.push(...createWindowDockCandidates(role, sourceBounds, target.role, target.bounds))
    }
  }

  const groupBounds = getBoundsUnion(getClassicMovingBoundsList(session, boundsByRole))
  if (groupBounds) {
    candidates.push(...createScreenDockCandidates(groupBounds))
  }

  return candidates.sort(compareDockCandidates)[0] ?? null
}

function rebaseClassicDragStartBounds(
  session: ClassicDragSession,
  pointer: ClassicDragPointer,
  appliedBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
): void {
  const deltaX = pointer.screenX - session.pointerStart.screenX
  const deltaY = pointer.screenY - session.pointerStart.screenY
  for (const role of session.movingRoles) {
    const bounds = appliedBounds[role]
    if (bounds) {
      session.startBounds[role] = moveBounds(bounds, -deltaX, -deltaY)
    }
  }
}

function absorbDockTargetIntoMainDrag(
  session: ClassicDragSession,
  candidate: ClassicDockCandidate,
  pointer: ClassicDragPointer,
  appliedBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>>
): Partial<Record<ClassicWindowRole, Electron.Rectangle>> {
  if (session.role !== 'main' || !isClassicWindowRole(candidate.targetRole)) {
    return appliedBounds
  }
  if (session.movingRoles.includes(candidate.targetRole)) {
    return appliedBounds
  }

  const targetBounds = session.allStartBounds[candidate.targetRole]
  if (!targetBounds) {
    return appliedBounds
  }

  session.movingRoles = [...session.movingRoles, candidate.targetRole]
  const nextBounds = {
    ...appliedBounds,
    [candidate.targetRole]: cloneBounds(targetBounds)
  }
  rebaseClassicDragStartBounds(session, pointer, nextBounds)
  session.activeDocks = []
  debugDragSession('classic-drag-absorb', {
    sessionId: session.id,
    targetRole: candidate.targetRole,
    movingRoles: session.movingRoles
  })
  return nextBounds
}

function getClassicDragProposedBounds(
  session: ClassicDragSession,
  pointer: ClassicDragPointer
): Partial<Record<ClassicWindowRole, Electron.Rectangle>> {
  const freeBounds = getClassicDragFreeBounds(session, pointer)
  session.freeBounds = freeBounds

  const maintained = maintainActiveClassicDocks(session, freeBounds)
  if (maintained) {
    session.activeDocks = maintained.activeDocks
    return maintained.bounds
  }

  session.activeDocks = []
  const candidate = getClassicDockCandidate(session, freeBounds)
  if (!candidate) {
    return freeBounds
  }

  let appliedBounds = applyDockCandidateToBounds(session, freeBounds, candidate)
  if (session.role === 'main' && isClassicWindowRole(candidate.targetRole)) {
    appliedBounds = absorbDockTargetIntoMainDrag(session, candidate, pointer, appliedBounds)
  } else {
    session.activeDocks = [relationshipFromCandidate(candidate)]
  }

  return appliedBounds
}

function applyClassicWindowBounds(boundsByRole: Partial<Record<ClassicWindowRole, Electron.Rectangle>>): void {
  for (const role of CLASSIC_LAYOUT_ROLES) {
    const bounds = boundsByRole[role]
    const window = getWindowByRole(role)
    if (!bounds || !window || window.isDestroyed() || window.isMaximized()) {
      continue
    }

    window.setBounds(bounds, false)
  }
}

function persistClassicWindowRoles(roles: ClassicWindowRole[]): void {
  for (const role of roles) {
    const window = getWindowByRole(role)
    if (window && !window.isDestroyed()) {
      persistWindowLayout(window)
    }
  }
}

function cancelClassicDragSession(): void {
  const session = classicDragSession
  if (!session) {
    return
  }

  applyClassicWindowBounds(session.startBounds)
  persistClassicWindowRoles(session.movingRoles)
  classicDragSession = null
}

function endClassicDragSession(): void {
  const session = classicDragSession
  if (!session) {
    return
  }

  if (Object.keys(session.appliedBounds).length > 0) {
    applyClassicWindowBounds(session.appliedBounds)
  }
  persistClassicWindowRoles(session.movingRoles)
  debugDragSession('classic-drag-end', {
    id: session.id,
    role: session.role,
    movingRoles: session.movingRoles
  })
  classicDragSession = null
}

function clearClassicDragSession(): void {
  classicDragSession = null
}

function startClassicDragSession(role: unknown, rawPointer: unknown): void {
  if (!isClassicWindowRole(role)) {
    return
  }

  const pointer = normalizeClassicDragPointer(rawPointer)
  const sourceWindow = getWindowByRole(role)
  if (!pointer || !sourceWindow || sourceWindow.isDestroyed() || !sourceWindow.isVisible() || sourceWindow.isMaximized()) {
    return
  }

  const entries = getVisibleClassicWindowEntries()
  const allStartBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>> = {}
  for (const entry of entries) {
    allStartBounds[entry.role] = cloneBounds(entry.bounds)
  }

  const movingRoles = role === 'main' ? getMainDockedComponent(entries).roles : [role]
  const mainComponent = role === 'main' ? getMainDockedComponent(entries) : null
  const startBounds: Partial<Record<ClassicWindowRole, Electron.Rectangle>> = {}
  for (const movingRole of movingRoles) {
    const bounds = mainComponent?.normalizedBounds[movingRole] || allStartBounds[movingRole]
    if (bounds) {
      startBounds[movingRole] = cloneBounds(bounds)
    }
    clearWindowPersistTimer(getWindowByRole(movingRole) || sourceWindow)
  }

  const session: ClassicDragSession = {
    id: ++classicDragSessionId,
    role,
    pointerStart: pointer,
    movingRoles,
    startBounds,
    allStartBounds,
    freeBounds: startBounds,
    appliedBounds: startBounds,
    activeDocks:
      role === 'main'
        ? []
        : (() => {
            const relationship = getInitialDockRelationshipForRole(role, entries)
            return relationship ? [relationship] : []
          })()
  }

  classicDragSession = session
  applyClassicWindowBounds(startBounds)
  debugDragSession('classic-drag-start', {
    id: session.id,
    role: session.role,
    movingRoles: session.movingRoles
  })
}

function updateClassicDragSession(rawPointer: unknown): void {
  const session = classicDragSession
  const pointer = normalizeClassicDragPointer(rawPointer)
  if (!session || !pointer) {
    return
  }

  const proposedBounds = getClassicDragProposedBounds(session, pointer)
  session.appliedBounds = proposedBounds
  applyClassicWindowBounds(proposedBounds)
}

function windowsOverlapOnAxis(aStart: number, aSize: number, bStart: number, bSize: number): boolean {
  return aStart < bStart + bSize && bStart < aStart + aSize
}

function isPersistedState(value: unknown): value is QianAppState {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as QianAppState
  return (
    Array.isArray(candidate.tracks) &&
    (candidate.schemaVersion === undefined || typeof candidate.schemaVersion === 'number') &&
    (typeof candidate.activeTrackId === 'string' || candidate.activeTrackId === null) &&
    typeof candidate.skin === 'string' &&
    typeof candidate.volume === 'number' &&
    typeof candidate.balance === 'number' &&
    typeof candidate.mode === 'string' &&
    Array.isArray(candidate.eqBands) &&
    (candidate.eqEnabled === undefined || typeof candidate.eqEnabled === 'boolean') &&
    (candidate.eqPresetId === undefined || typeof candidate.eqPresetId === 'string') &&
    (candidate.eqPreamp === undefined || typeof candidate.eqPreamp === 'number') &&
    (candidate.userEqPresets === undefined || Array.isArray(candidate.userEqPresets)) &&
    typeof candidate.lyricOffset === 'number' &&
    (candidate.lyricFontScale === undefined || typeof candidate.lyricFontScale === 'number') &&
    (candidate.lyricDisplayPresetId === undefined || typeof candidate.lyricDisplayPresetId === 'string') &&
    (candidate.userLyricDisplayPresets === undefined || Array.isArray(candidate.userLyricDisplayPresets)) &&
    (candidate.desktopLyricsOpacity === undefined || typeof candidate.desktopLyricsOpacity === 'number') &&
    (candidate.desktopLyricsLocked === undefined || typeof candidate.desktopLyricsLocked === 'boolean') &&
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
        { label: '重置经典布局', accelerator: 'CommandOrControl+Alt+R', click: () => resetClassicWindowLayout() },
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
      { label: '重置经典布局', click: () => resetClassicWindowLayout() },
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

  const panelRole: WindowRole = `panel-${kind}`
  const config = getRoleConfig(panelRole) || getSkinManifest('myth-purple').windows[kind]
  const panelWindow = new BrowserWindow({
    width: config.width,
    height: config.height,
    ...getInitialWindowOptions(panelRole),
    minWidth: config.minWidth,
    minHeight: config.minHeight,
    frame: false,
    show: false,
    backgroundColor: '#101014',
    title: PANEL_WINDOW_TITLES[kind],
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
  activeSkinId = readPersistedSkinIdSync()
  const config = getRoleConfig('main') || getSkinManifest('myth-purple').windows.main
  mainWindow = new BrowserWindow({
    width: config.width,
    height: config.height,
    ...getInitialWindowOptions('main'),
    minWidth: config.minWidth,
    minHeight: config.minHeight,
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
      eqAnalyzerLevels: Array.isArray(candidate.eqAnalyzerLevels)
        ? candidate.eqAnalyzerLevels.filter((level) => Number.isFinite(level)).slice(0, 32)
        : [],
      eqAnalyzerPeaks: Array.isArray(candidate.eqAnalyzerPeaks)
        ? candidate.eqAnalyzerPeaks.filter((level) => Number.isFinite(level)).slice(0, 32)
        : [],
      eqAnalyzerMode: isEqAnalyzerMode(candidate.eqAnalyzerMode) ? candidate.eqAnalyzerMode : 'spectrum',
      eqPeakHoldEnabled: Boolean(candidate.eqPeakHoldEnabled),
      eqEnabled: candidate.eqEnabled !== false,
      eqPresetId: candidate.eqPresetId || 'flat',
      eqPreamp: Number.isFinite(candidate.eqPreamp) ? candidate.eqPreamp : 0,
      userEqPresets: Array.isArray(candidate.userEqPresets) ? candidate.userEqPresets : [],
      lyricOffset: Number.isFinite(candidate.lyricOffset) ? candidate.lyricOffset : 0,
      lyricFontScale: Number.isFinite(candidate.lyricFontScale) ? candidate.lyricFontScale : 1,
      lyricDisplayPresetId: candidate.lyricDisplayPresetId || 'standard',
      userLyricDisplayPresets: Array.isArray(candidate.userLyricDisplayPresets)
        ? candidate.userLyricDisplayPresets
        : [],
      desktopLyricsOpacity: Number.isFinite(candidate.desktopLyricsOpacity) ? candidate.desktopLyricsOpacity : 0.92,
      desktopLyricsLocked: Boolean(candidate.desktopLyricsLocked),
      isPlaying: Boolean(candidate.isPlaying),
      currentTime: Number.isFinite(candidate.currentTime) ? candidate.currentTime : 0,
      duration: Number.isFinite(candidate.duration) ? candidate.duration : 0,
      title: candidate.title || 'Qian Neo',
      artist: candidate.artist || ''
    }
    activeSkinId = isSkinId(latestPanelSnapshot.skin) ? latestPanelSnapshot.skin : activeSkinId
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

  ipcMain.handle(
    'converter:convert-track',
    async (event, track: unknown, format: unknown, encoderPresetId: unknown): Promise<ConversionResult> => {
    if (!track || typeof track !== 'object') {
      return { ok: false, error: 'No track selected' }
    }

    if (!isConversionFormat(format)) {
      return { ok: false, error: 'Unsupported conversion format' }
    }

    const normalizedEncoderPresetId = normalizeConversionEncoderPresetId(format, encoderPresetId)
    const audioTrack = track as AudioTrack
    const preset = getConversionPreset(format, normalizedEncoderPresetId)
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
      await convertTrackWithFfmpeg(audioTrack, format, result.filePath, normalizedEncoderPresetId)
      await archiveSingleConversionResult(audioTrack, format, normalizedEncoderPresetId, result.filePath).catch(() => undefined)
      return { ok: true, outputPath: result.filePath }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Conversion failed'
      }
    }
    }
  )

  ipcMain.handle('converter:batch-snapshot', () => cloneConversionQueueSnapshot(conversionQueueSnapshot))

  ipcMain.handle('converter:list-history', () => loadConversionHistorySync())

  ipcMain.handle('converter:clear-history', async () => {
    await saveConversionHistory([])
    return true
  })

  ipcMain.handle('converter:export-history', async (event): Promise<ConversionLogExportResult> => {
    const entries = loadConversionHistorySync()
    const parentWindow = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const saveOptions = {
      title: 'Export conversion log',
      defaultPath: 'Qian Neo Conversion Log.json',
      filters: [
        {
          name: 'Qian Neo Conversion Log',
          extensions: ['json']
        }
      ]
    }
    const result = parentWindow ? await dialog.showSaveDialog(parentWindow, saveOptions) : await dialog.showSaveDialog(saveOptions)

    if (result.canceled || !result.filePath) {
      return { ok: false }
    }

    try {
      await writeFile(result.filePath, serializeConversionHistoryLog(entries), 'utf8')
      return { ok: true, outputPath: result.filePath }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Conversion log export failed'
      }
    }
  })

  ipcMain.handle('converter:reveal-path', async (_event, targetPath: unknown) => {
    if (typeof targetPath !== 'string' || !targetPath) {
      return false
    }

    try {
      const targetStat = await stat(targetPath)
      if (targetStat.isDirectory()) {
        return (await shell.openPath(targetPath)) === ''
      }

      shell.showItemInFolder(targetPath)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('converter:cancel-batch', (): ConversionQueueSnapshot => {
    if (!isConversionQueueActive()) {
      return cloneConversionQueueSnapshot(conversionQueueSnapshot)
    }

    conversionCancelRequested = true
    conversionQueueSnapshot = {
      ...conversionQueueSnapshot,
      status: 'canceling'
    }
    conversionBatchAbortController?.abort()
    broadcastConversionQueueProgress(true)
    return cloneConversionQueueSnapshot(conversionQueueSnapshot)
  })

  ipcMain.handle(
    'converter:start-batch',
    async (
      event,
      tracks: unknown,
      format: unknown,
      namingTemplate: unknown,
      encoderPresetId: unknown
    ): Promise<ConversionQueueSnapshot> => {
    if (isConversionQueueActive()) {
      return cloneConversionQueueSnapshot(conversionQueueSnapshot)
    }

    if (!isConversionFormat(format)) {
      return createConversionQueueError('Unsupported conversion format')
    }

    if (!Array.isArray(tracks)) {
      return createConversionQueueError('No tracks selected')
    }

    const audioTracks = tracks.filter(isAudioTrackLike)
    if (audioTracks.length === 0) {
      return createConversionQueueError('No tracks selected')
    }

    const parentWindow = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const result = parentWindow
      ? await dialog.showOpenDialog(parentWindow, {
          title: 'Choose batch conversion output folder',
          properties: ['openDirectory', 'createDirectory']
        })
      : await dialog.showOpenDialog({
          title: 'Choose batch conversion output folder',
          properties: ['openDirectory', 'createDirectory']
        })

    if (result.canceled || result.filePaths.length === 0) {
      return cloneConversionQueueSnapshot(conversionQueueSnapshot)
    }

    const outputDir = result.filePaths[0]
      return startConversionBatchInDirectory(
        audioTracks,
        format,
        outputDir,
        normalizeConversionNamingTemplate(namingTemplate),
        normalizeConversionEncoderPresetId(format, encoderPresetId)
      )
    }
  )

  ipcMain.handle(
    'converter:retry-batch',
    async (
      _event,
      tracks: unknown,
      format: unknown,
      outputDir: unknown,
      namingTemplate: unknown,
      encoderPresetId: unknown
    ): Promise<ConversionQueueSnapshot> => {
      if (isConversionQueueActive()) {
        return cloneConversionQueueSnapshot(conversionQueueSnapshot)
      }

      if (!isConversionFormat(format)) {
        return createConversionQueueError('Unsupported conversion format')
      }

      if (typeof outputDir !== 'string' || !outputDir) {
        return createConversionQueueError('No output folder selected')
      }

      if (!Array.isArray(tracks)) {
        return createConversionQueueError('No tracks selected')
      }

      const audioTracks = tracks.filter(isAudioTrackLike)
      if (audioTracks.length === 0) {
        return createConversionQueueError('No tracks selected')
      }

      return startConversionBatchInDirectory(
        audioTracks,
        format,
        outputDir,
        normalizeConversionNamingTemplate(namingTemplate),
        normalizeConversionEncoderPresetId(format, encoderPresetId)
      )
    }
  )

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

  ipcMain.handle('skins:list', () => listSkinManifests())

  ipcMain.handle('skins:import-manifest', async (): Promise<SkinImportResult> => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import Qian Neo skin manifest',
      properties: ['openFile'],
      filters: [
        {
          name: 'Qian Neo Skin Manifest',
          extensions: ['json']
        }
      ]
    })

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false }
    }

    try {
      const raw = await readFile(result.filePaths[0], 'utf8')
      const parsed = JSON.parse(raw) as unknown
      const normalized = normalizeImportedSkinManifest(parsed)
      if (!normalized.ok || !normalized.skin) {
        return normalized
      }

      const warnings = normalized.warnings ?? []
      const skinWithAssets = await copySkinAssetPackage(parsed, normalized.skin, dirname(result.filePaths[0]), warnings)
      const installed = loadInstalledSkinsSync()
      const didReplace = installed.some((skin) => skin.id === skinWithAssets.id)
      const next = [...installed.filter((skin) => skin.id !== skinWithAssets.id), skinWithAssets]
      await saveInstalledSkins(next)
      return {
        ...normalized,
        skin: skinWithAssets,
        warnings,
        summary: `${didReplace ? 'Updated' : 'Imported'} ${skinWithAssets.name}`
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Skin import failed' }
    }
  })

  ipcMain.handle('skins:remove', async (_event, skinId: unknown): Promise<boolean> => {
    if (!isSkinId(skinId) || isBuiltInSkinId(skinId)) {
      return false
    }

    const installed = loadInstalledSkinsSync()
    const next = installed.filter((skin) => skin.id !== skinId)
    await saveInstalledSkins(next)
    if (next.length !== installed.length) {
      await rm(getSkinAssetsPath(skinId), { recursive: true, force: true }).catch(() => undefined)
    }
    return next.length !== installed.length
  })

  ipcMain.handle('skins:reveal-assets', async (_event, skinId: unknown): Promise<boolean> => {
    if (!isSkinId(skinId)) {
      return false
    }

    const skin = listSkinManifests().find((item) => item.id === skinId)
    const firstInstalledAsset = skin?.assetPackage?.files.find((file) => file.installedPath)?.installedPath
    if (firstInstalledAsset) {
      shell.showItemInFolder(firstInstalledAsset)
      return true
    }

    try {
      const assetsDir = getSkinAssetsPath(skinId)
      const assetsStat = await stat(assetsDir)
      if (assetsStat.isDirectory()) {
        return (await shell.openPath(assetsDir)) === ''
      }
    } catch {
      return false
    }

    return false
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

  ipcMain.handle('window:reset-classic-layout', () => resetClassicWindowLayout())

  ipcMain.handle('window:list-layout-presets', () => loadLayoutPresetsSync())

  ipcMain.handle('window:save-layout-preset', async (_event, name: unknown): Promise<ClassicLayoutPreset | null> => {
    try {
      return await saveCurrentLayoutPreset(name)
    } catch {
      return null
    }
  })

  ipcMain.handle(
    'window:rename-layout-preset',
    async (_event, presetId: unknown, name: unknown): Promise<ClassicLayoutPreset | null> => {
      try {
        return await renameLayoutPreset(presetId, name)
      } catch {
        return null
      }
    }
  )

  ipcMain.handle(
    'window:overwrite-layout-preset',
    async (_event, presetId: unknown): Promise<ClassicLayoutPreset | null> => {
      try {
        return await overwriteLayoutPreset(presetId)
      } catch {
        return null
      }
    }
  )

  ipcMain.handle('window:apply-layout-preset', (_event, presetId: unknown) => applyClassicLayoutPreset(presetId))

  ipcMain.handle('window:delete-layout-preset', async (_event, presetId: unknown) => deleteLayoutPreset(presetId))

  ipcMain.handle('window:import-layout-presets', async (event): Promise<LayoutPresetTransferResult> => {
    return importLayoutPresets(BrowserWindow.fromWebContents(event.sender) || mainWindow)
  })

  ipcMain.handle(
    'window:export-layout-preset',
    async (event, presetId: unknown): Promise<LayoutPresetTransferResult> => {
      return exportLayoutPreset(presetId, BrowserWindow.fromWebContents(event.sender) || mainWindow)
    }
  )

  ipcMain.on('window:start-classic-drag', (_event, role: unknown, pointer: unknown) => {
    startClassicDragSession(role, pointer)
  })

  ipcMain.on('window:update-classic-drag', (_event, pointer: unknown) => {
    updateClassicDragSession(pointer)
  })

  ipcMain.on('window:end-classic-drag', () => {
    endClassicDragSession()
  })

  ipcMain.on('window:cancel-classic-drag', () => {
    cancelClassicDragSession()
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
      isPlaying: Boolean(candidate.isPlaying),
      opacity: Number.isFinite(candidate.opacity) ? candidate.opacity : 0.92,
      locked: Boolean(candidate.locked)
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
