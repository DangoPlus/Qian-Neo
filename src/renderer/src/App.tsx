import {
  Album,
  ArrowDown,
  ArrowUp,
  AudioLines,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Check,
  Disc3,
  FolderOpen,
  ListMusic,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  MoreVertical,
  Music,
  Pause,
  Pin,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SlidersHorizontal,
  Pencil,
  StepBack,
  StepForward,
  Trash2,
  Unlock,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type {
  AudioTrack,
  ClassicDragPointer,
  ClassicLayoutPreset,
  ClassicWindowRole,
  ConversionEncoderPresetId,
  ConversionFormat,
  ConversionHistoryEntry,
  ConversionQueueSnapshot,
  DesktopLyricPayload,
  BuiltInEqualizerPresetId,
  EqAnalyzerMode,
  EqualizerBand,
  EqualizerPreset,
  EqualizerPresetId,
  LyricDisplayPreset,
  LyricDisplayPresetId,
  LyricLine,
  PanelWindowKind,
  PanelWindowSnapshot,
  PlaybackMode,
  PlayerCommandMessage,
  QianAppState,
  SkinId,
  SkinImportResult,
  SkinManifest
} from '../../shared/types'
import { DEFAULT_CONVERSION_NAMING_TEMPLATE, DEFAULT_ENCODER_PRESET_BY_FORMAT } from '../../shared/conversion'
import { SKINS } from './skins'

const STORAGE_KEY = 'qian-neo-state-v1'
const APP_STATE_SCHEMA_VERSION = 2
const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
const ANALYZER_BAND_COUNT = 16
const PANEL_KINDS: PanelWindowKind[] = ['playlist', 'lyrics', 'equalizer']
const LAYOUT_PREVIEW_ROLES: ClassicWindowRole[] = ['main', 'panel-playlist', 'panel-lyrics', 'panel-equalizer']
const LAYOUT_PREVIEW_LABELS: Record<ClassicWindowRole, string> = {
  main: '主',
  'panel-playlist': '列',
  'panel-lyrics': '词',
  'panel-equalizer': '均'
}
const SKIN_WINDOW_LABELS: Record<keyof SkinManifest['windows'], string> = {
  main: '主',
  playlist: '列',
  lyrics: '词',
  equalizer: '均'
}
const CUSTOM_EQ_PRESET_ID: EqualizerPresetId = 'custom'
const EQ_PRESETS: Array<EqualizerPreset & { id: BuiltInEqualizerPresetId }> = [
  { id: 'flat', name: '平直', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'pop', name: '流行', gains: [2, 3, 2, 0, -1, 1, 3, 4, 4, 3] },
  { id: 'rock', name: '摇滚', gains: [5, 4, 3, 1, -1, 1, 3, 5, 5, 4] },
  { id: 'vocal', name: '人声', gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  { id: 'bass', name: '低音', gains: [6, 5, 4, 2, 0, -1, -2, -2, -1, 0] }
]
const LYRIC_DISPLAY_PRESETS: LyricDisplayPreset[] = [
  {
    id: 'standard',
    name: '标准',
    lyricFontScale: 1,
    desktopLyricsOpacity: 0.92,
    desktopLyricsLocked: false
  },
  {
    id: 'large',
    name: '大字',
    lyricFontScale: 1.22,
    desktopLyricsOpacity: 1,
    desktopLyricsLocked: false
  },
  {
    id: 'compact',
    name: '紧凑',
    lyricFontScale: 0.9,
    desktopLyricsOpacity: 0.78,
    desktopLyricsLocked: true
  }
]
const MIN_LYRIC_FONT_SCALE = 0.85
const MAX_LYRIC_FONT_SCALE = 1.45
const CONVERSION_ENCODER_PRESETS: Record<
  ConversionFormat,
  Array<{ id: ConversionEncoderPresetId; label: string; detail: string }>
> = {
  wav: [
    { id: 'wav-pcm16', label: 'PCM 16', detail: '兼容' },
    { id: 'wav-pcm24', label: 'PCM 24', detail: '高动态' }
  ],
  mp3: [
    { id: 'mp3-small', label: '128k', detail: '小体积' },
    { id: 'mp3-standard', label: '192k', detail: '标准' },
    { id: 'mp3-high', label: '320k', detail: '高质量' }
  ],
  flac: [
    { id: 'flac-fast', label: '快速', detail: 'level 0' },
    { id: 'flac-balanced', label: '均衡', detail: 'level 5' },
    { id: 'flac-archive', label: '归档', detail: 'level 8' }
  ],
  m4a: [
    { id: 'm4a-small', label: '128k', detail: '小体积' },
    { id: 'm4a-standard', label: '192k', detail: '标准' },
    { id: 'm4a-high', label: '256k', detail: '高质量' }
  ]
}

function createDefaultEq(): EqualizerBand[] {
  return EQ_FREQUENCIES.map((frequency) => ({ frequency, gain: 0 }))
}

function createEqFromPreset(presetId: EqualizerPresetId): EqualizerBand[] {
  const preset = EQ_PRESETS.find((item) => item.id === presetId) || EQ_PRESETS[0]
  return EQ_FREQUENCIES.map((frequency, index) => ({ frequency, gain: preset.gains[index] ?? 0 }))
}

function createUserPresetId(): `user-${string}` {
  return `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function normalizePresetName(value: string, fallback: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized || fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function dbToGain(value: number): number {
  return Math.pow(10, value / 20)
}

function getPresetBarHeight(gain: number): string {
  return `${Math.max(12, Math.round((Math.abs(gain) / 12) * 100))}%`
}

function formatPresetPreamp(preamp?: number): string {
  if (!preamp) {
    return ''
  }
  return `前置 ${preamp > 0 ? '+' : ''}${preamp.toFixed(0)}`
}

function createDefaultPanelVisibility(): Record<PanelWindowKind, boolean> {
  return {
    playlist: true,
    lyrics: true,
    equalizer: true
  }
}

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '00:00'
  }

  const minutes = Math.floor(value / 60)
  const seconds = Math.floor(value % 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function formatHistoryClock(value?: number): string {
  if (!value) {
    return ''
  }

  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatShortDuration(valueMs: number): string {
  if (!Number.isFinite(valueMs) || valueMs <= 0) {
    return '00:00'
  }

  const totalSeconds = Math.max(0, Math.round(valueMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function getConversionProgressEstimate(snapshot: ConversionQueueSnapshot | null): {
  ratio: number
  label: string
  detail: string
} {
  if (!snapshot || snapshot.total <= 0) {
    return { ratio: 0, label: '0%', detail: '空闲' }
  }

  const settled = snapshot.items.filter((item) => item.status === 'done' || item.status === 'failed' || item.status === 'canceled').length
  const runningItem = snapshot.items[snapshot.currentIndex]
  const ratio = Math.min(
    1,
    Math.max(
      0,
      snapshot.progress ??
        snapshot.items.reduce((total, item) => {
          if (item.status === 'done' || item.status === 'failed' || item.status === 'canceled') {
            return total + 1
          }
          return total + Math.max(0, Math.min(1, item.progress ?? 0))
        }, 0) / snapshot.total
    )
  )
  const percent = Math.round(ratio * 100)
  const startedAt = snapshot.startedAt || 0
  const elapsed = startedAt ? Date.now() - startedAt : 0
  const settledForEta = Math.max(1, settled)
  const remainingItems = Math.max(0, snapshot.total - settled)
  const eta =
    snapshot.status === 'running' && typeof snapshot.etaSeconds === 'number'
      ? snapshot.etaSeconds * 1000
      : snapshot.status === 'running' && typeof runningItem?.etaSeconds === 'number'
        ? runningItem.etaSeconds * 1000
        : snapshot.status === 'running' && elapsed > 0 && settled > 0
          ? (elapsed / settledForEta) * remainingItems
      : 0
  const parts = [`${settled}/${snapshot.total}`, `耗时 ${formatShortDuration(elapsed)}`]
  if (eta > 0) {
    parts.push(`剩余 ${formatShortDuration(eta)}`)
  }
  if (snapshot.speed) {
    parts.push(snapshot.speed)
  }

  return {
    ratio,
    label: `${percent}%`,
    detail: parts.join(' · ')
  }
}

function formatConversionItemStatus(status: string): string {
  switch (status) {
    case 'pending':
      return '等待'
    case 'running':
      return '转换中'
    case 'done':
      return '完成'
    case 'failed':
      return '失败'
    case 'canceled':
      return '取消'
    default:
      return '未知'
  }
}

function formatConversionItemDetail(item: {
  progress?: number
  processedSeconds?: number
  etaSeconds?: number
  speed?: string
  bitrate?: string
  error?: string
  outputPath?: string
}): string {
  if (item.error) {
    return item.error
  }

  const parts: string[] = []
  if (typeof item.progress === 'number') {
    parts.push(`${Math.round(Math.max(0, Math.min(1, item.progress)) * 100)}%`)
  }
  if (typeof item.processedSeconds === 'number' && item.processedSeconds > 0) {
    parts.push(formatShortDuration(item.processedSeconds * 1000))
  }
  if (typeof item.etaSeconds === 'number' && item.etaSeconds > 0) {
    parts.push(`剩余 ${formatShortDuration(item.etaSeconds * 1000)}`)
  }
  if (item.speed) {
    parts.push(item.speed)
  }
  if (item.bitrate && item.bitrate !== 'N/A') {
    parts.push(item.bitrate)
  }

  return parts.join(' · ') || item.outputPath || ''
}

function formatConversionEntryStatus(status: string): string {
  switch (status) {
    case 'idle':
      return '空闲'
    case 'running':
      return '运行中'
    case 'canceling':
      return '停止中'
    case 'finished':
      return '完成'
    case 'canceled':
      return '已停止'
    case 'failed':
      return '失败'
    default:
      return status
  }
}

type LayoutPreviewRect = {
  role: ClassicWindowRole
  label: string
  className: string
  style: CSSProperties
}

type LayoutPresetStatus = {
  type: 'ok' | 'error'
  message: string
}

function formatSkinLegalStatus(status: SkinManifest['legalStatus']): string {
  return status === 'licensed-assets-required' ? '授权素材' : '原创复刻'
}

function formatSkinWindowSummary(skinManifest: SkinManifest): string {
  return (Object.entries(skinManifest.windows) as Array<[keyof SkinManifest['windows'], SkinManifest['windows'][keyof SkinManifest['windows']]]>)
    .map(([key, geometry]) => `${SKIN_WINDOW_LABELS[key]} ${geometry.width}x${geometry.height}`)
    .join(' / ')
}

function formatSkinDensitySummary(skinManifest: SkinManifest): string {
  return `T${skinManifest.density.titlebarHeight} R${skinManifest.density.trackRowHeight} L${skinManifest.density.lyricLineHeight}`
}

function formatSkinAssetStatus(skinManifest: SkinManifest): string {
  const assetPackage = skinManifest.assetPackage
  if (!assetPackage || assetPackage.status === 'none') {
    return skinManifest.legalStatus === 'licensed-assets-required' ? '素材缺失' : '无素材'
  }

  const installedCount = assetPackage.files.filter((file) => file.installedPath).length
  const totalSize = assetPackage.files.reduce((sum, file) => sum + (file.size ?? 0), 0)
  const sizeLabel = totalSize > 0 ? `${Math.max(1, Math.round(totalSize / 1024))}KB` : ''
  const integrityLabel =
    assetPackage.integrityStatus === 'verified'
      ? '已校验'
      : assetPackage.integrityStatus === 'mismatch'
        ? '校验失配'
        : assetPackage.integrityStatus === 'incomplete'
          ? '缺文件'
          : '未校验'
  const statusLabel =
    assetPackage.status === 'installed'
      ? '素材已安装'
      : assetPackage.status === 'partial'
        ? '素材部分安装'
        : assetPackage.status === 'missing'
          ? '素材缺失'
          : '素材已声明'
  return `${statusLabel} ${installedCount}/${assetPackage.files.length} ${integrityLabel}${sizeLabel ? ` ${sizeLabel}` : ''}`
}

function canRevealSkinAssets(skinManifest: SkinManifest): boolean {
  return Boolean(skinManifest.assetPackage?.files.some((file) => file.installedPath))
}

function createLayoutPreviewRects(preset: ClassicLayoutPreset | null): LayoutPreviewRect[] {
  if (!preset) {
    return []
  }

  const entries = LAYOUT_PREVIEW_ROLES.map((role) => ({ role, bounds: preset.bounds[role] })).filter(
    (entry) =>
      entry.bounds &&
      Number.isFinite(entry.bounds.x) &&
      Number.isFinite(entry.bounds.y) &&
      Number.isFinite(entry.bounds.width) &&
      Number.isFinite(entry.bounds.height)
  )

  if (entries.length === 0) {
    return []
  }

  const minX = Math.min(...entries.map((entry) => entry.bounds.x))
  const minY = Math.min(...entries.map((entry) => entry.bounds.y))
  const maxX = Math.max(...entries.map((entry) => entry.bounds.x + Math.max(entry.bounds.width, 1)))
  const maxY = Math.max(...entries.map((entry) => entry.bounds.y + Math.max(entry.bounds.height, 1)))
  const spanX = Math.max(maxX - minX, 1)
  const spanY = Math.max(maxY - minY, 1)

  return entries.map((entry) => {
    const bounds = entry.bounds
    return {
      role: entry.role,
      label: LAYOUT_PREVIEW_LABELS[entry.role],
      className: `layout-preview-${entry.role.replace('panel-', '')}`,
      style: {
        left: `${((bounds.x - minX) / spanX) * 100}%`,
        top: `${((bounds.y - minY) / spanY) * 100}%`,
        width: `${(Math.max(bounds.width, 1) / spanX) * 100}%`,
        height: `${(Math.max(bounds.height, 1) / spanY) * 100}%`
      }
    }
  })
}

function parseLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = []
  const timePattern = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g

  for (const sourceLine of raw.split(/\r?\n/)) {
    const matches = Array.from(sourceLine.matchAll(timePattern))
    if (matches.length === 0) continue

    const text = sourceLine.replace(timePattern, '').trim()
    for (const match of matches) {
      const minutes = Number(match[1])
      const seconds = Number(match[2])
      const millisText = (match[3] || '0').padEnd(3, '0').slice(0, 3)
      lines.push({
        time: minutes * 60 + seconds + Number(millisText) / 1000,
        text
      })
    }
  }

  return lines.sort((a, b) => a.time - b.time)
}

function modeIcon(mode: PlaybackMode) {
  switch (mode) {
    case 'repeat-all':
      return <Repeat size={17} />
    case 'repeat-one':
      return <Repeat1 size={17} />
    case 'shuffle':
      return <Shuffle size={17} />
    default:
      return <ChevronsRight size={17} />
  }
}

function nextMode(mode: PlaybackMode): PlaybackMode {
  const order: PlaybackMode[] = ['order', 'repeat-all', 'repeat-one', 'shuffle']
  return order[(order.indexOf(mode) + 1) % order.length]
}

function loadStoredState(): QianAppState {
  const fallback: QianAppState = {
    schemaVersion: APP_STATE_SCHEMA_VERSION,
    tracks: [],
    activeTrackId: null,
    skin: 'myth-purple',
    volume: 0.8,
    balance: 0,
    mode: 'repeat-all',
    eqBands: createDefaultEq(),
    eqEnabled: true,
    eqPresetId: 'flat',
    eqPreamp: 0,
    eqAnalyzerMode: 'spectrum',
    eqPeakHoldEnabled: false,
    userEqPresets: [],
    lyricOffset: 0,
    lyricFontScale: 1,
    lyricDisplayPresetId: 'standard',
    userLyricDisplayPresets: [],
    desktopLyricsOpacity: 0.92,
    desktopLyricsLocked: false,
    showMini: false,
    lastPosition: 0
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    return { ...fallback, ...JSON.parse(raw), schemaVersion: APP_STATE_SCHEMA_VERSION }
  } catch {
    return fallback
  }
}

function upsertTracks(existing: AudioTrack[], incoming: AudioTrack[]): AudioTrack[] {
  const byPath = new Map(existing.map((track) => [track.path, track]))
  for (const track of incoming) {
    byPath.set(track.path, track)
  }
  return Array.from(byPath.values())
}

function moveTrackToTarget(
  tracks: AudioTrack[],
  trackId: string,
  targetTrackId: string,
  insertAfter: boolean
): AudioTrack[] {
  if (trackId === targetTrackId) return tracks
  const moving = tracks.find((track) => track.id === trackId)
  if (!moving) return tracks

  const withoutMoving = tracks.filter((track) => track.id !== trackId)
  const targetIndex = withoutMoving.findIndex((track) => track.id === targetTrackId)
  if (targetIndex < 0) return tracks

  const insertIndex = targetIndex + (insertAfter ? 1 : 0)
  return [...withoutMoving.slice(0, insertIndex), moving, ...withoutMoving.slice(insertIndex)]
}

function moveTracksByDirection(
  tracks: AudioTrack[],
  trackIds: string[],
  direction: 'up' | 'down' | 'top' | 'bottom'
): AudioTrack[] {
  const selected = new Set(trackIds)
  if (selected.size === 0) return tracks

  if (direction === 'top') {
    return [...tracks.filter((track) => selected.has(track.id)), ...tracks.filter((track) => !selected.has(track.id))]
  }

  if (direction === 'bottom') {
    return [...tracks.filter((track) => !selected.has(track.id)), ...tracks.filter((track) => selected.has(track.id))]
  }

  const next = [...tracks]
  if (direction === 'up') {
    for (let index = 1; index < next.length; index += 1) {
      if (selected.has(next[index].id) && !selected.has(next[index - 1].id)) {
        const previous = next[index - 1]
        next[index - 1] = next[index]
        next[index] = previous
      }
    }
    return next
  }

  for (let index = next.length - 2; index >= 0; index -= 1) {
    if (selected.has(next[index].id) && !selected.has(next[index + 1].id)) {
      const nextTrack = next[index + 1]
      next[index + 1] = next[index]
      next[index] = nextTrack
    }
  }
  return next
}

const DESKTOP_LYRIC_FALLBACK: DesktopLyricPayload = {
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

const PANEL_SNAPSHOT_FALLBACK: PanelWindowSnapshot = {
  skin: 'myth-purple',
  tracks: [],
  activeTrackId: null,
  activeLyricIndex: -1,
  lyrics: [],
  eqBands: createDefaultEq(),
  eqAnalyzerLevels: Array.from({ length: ANALYZER_BAND_COUNT }, () => 0),
  eqAnalyzerPeaks: Array.from({ length: ANALYZER_BAND_COUNT }, () => 0),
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

function DesktopLyricsWindow(): JSX.Element {
  const [payload, setPayload] = useState<DesktopLyricPayload>(DESKTOP_LYRIC_FALLBACK)
  const [availableSkins, setAvailableSkins] = useState<SkinManifest[]>(SKINS)

  useEffect(() => {
    return window.qian.desktopLyrics.onUpdate(setPayload)
  }, [])

  useEffect(() => {
    void window.qian.skins.list().then(setAvailableSkins)
  }, [])

  return (
    <div
      className={`desktop-lyrics-window window-shell ${getSkinClassName(payload.skin, availableSkins)} ${
        payload.locked ? 'is-locked' : ''
      }`}
      style={getSkinShellStyle(payload.skin, availableSkins, { opacity: payload.opacity })}
    >
      <div className="desktop-lyrics-drag">
        <div className="desktop-lyrics-meta">
          <span>{payload.title}</span>
          <small>{payload.artist || (payload.isPlaying ? '正在播放' : 'Qian Neo')}</small>
        </div>
        <div className="desktop-lyrics-controls">
          <label className="desktop-opacity" title="透明度">
            <input
              type="range"
              min={0.45}
              max={1}
              step={0.05}
              value={payload.opacity}
              onChange={(event) =>
                void window.qian.player.sendCommand({
                  command: 'set-desktop-lyrics-opacity',
                  desktopLyricsOpacity: Number(event.currentTarget.value)
                })
              }
            />
          </label>
          <button
            className={`desktop-close ${payload.locked ? 'is-active' : ''}`}
            title={payload.locked ? '解锁桌面歌词' : '锁定桌面歌词'}
            onClick={() =>
              void window.qian.player.sendCommand({
                command: 'set-desktop-lyrics-locked',
                desktopLyricsLocked: !payload.locked
              })
            }
          >
            {payload.locked ? <Lock size={15} /> : <Unlock size={15} />}
          </button>
          <button className="desktop-close" title="隐藏桌面歌词" onClick={() => void window.qian.desktopLyrics.hide()}>
            <X size={16} />
          </button>
        </div>
      </div>
      <div className="desktop-lyrics-lines">
        <span>{payload.previousLine}</span>
        <strong>{payload.line}</strong>
        <span>{payload.nextLine}</span>
      </div>
    </div>
  )
}

function formatTrackLine(track: AudioTrack): string {
  const artist = track.artist && track.artist !== 'Unknown Artist' ? `${track.artist} - ` : ''
  return `${artist}${track.title}`
}

function getSkinClassName(skin: SkinId, skins: SkinManifest[] = SKINS): string {
  return skins.find((item) => item.id === skin)?.cssClass || SKINS[0].cssClass
}

function getSkinManifestForId(skin: SkinId, skins: SkinManifest[] = SKINS): SkinManifest {
  return skins.find((item) => item.id === skin) || SKINS[0]
}

function getSkinShellStyle(skin: SkinId, skins: SkinManifest[] = SKINS, extra?: CSSProperties): CSSProperties {
  const manifest = getSkinManifestForId(skin, skins)
  const backgroundAsset = manifest.assetPackage?.files.find(
    (file) => file.role === 'background' && file.url && file.integrity !== 'mismatch'
  )
  const style: CSSProperties = {
    '--titlebar-height': `${manifest.density.titlebarHeight}px`,
    '--track-row-height': `${manifest.density.trackRowHeight}px`,
    '--lyric-line-height': `${manifest.density.lyricLineHeight}px`,
    ...(extra ?? {})
  } as CSSProperties

  if (backgroundAsset?.url) {
    return {
      ...style,
      '--skin-asset-background-image': `url("${backgroundAsset.url}")`,
      '--skin-asset-background-opacity': '0.58'
    } as CSSProperties
  }

  return style
}

const CLASSIC_DRAG_IGNORE_SELECTOR = 'button, input, select, textarea, a, [role="button"], [data-no-window-drag="true"]'

function getClassicDragPointer(event: Pick<PointerEvent, 'screenX' | 'screenY'>): ClassicDragPointer {
  return {
    screenX: Math.round(event.screenX),
    screenY: Math.round(event.screenY)
  }
}

function shouldStartClassicDrag(event: ReactPointerEvent<HTMLElement>): boolean {
  if (event.button !== 0) {
    return false
  }

  const target = event.target
  return !(target instanceof Element && target.closest(CLASSIC_DRAG_IGNORE_SELECTOR))
}

function useClassicWindowDrag(role: ClassicWindowRole): {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void
} {
  const dragRef = useRef<{ pointerId: number; didEnd: boolean } | null>(null)

  const endDrag = useCallback((event: ReactPointerEvent<HTMLElement>, shouldCancel = false) => {
    const state = dragRef.current
    if (!state || state.pointerId !== event.pointerId || state.didEnd) {
      return
    }

    state.didEnd = true
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (shouldCancel) {
      window.qian.window.cancelClassicDrag()
    } else {
      window.qian.window.endClassicDrag()
    }
  }, [])

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!shouldStartClassicDrag(event)) {
        return
      }

      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      dragRef.current = { pointerId: event.pointerId, didEnd: false }
      window.qian.window.startClassicDrag(role, getClassicDragPointer(event.nativeEvent))
    },
    [role]
  )

  const updateDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const state = dragRef.current
    if (!state || state.pointerId !== event.pointerId || state.didEnd) {
      return
    }

    event.preventDefault()
    window.qian.window.updateClassicDrag(getClassicDragPointer(event.nativeEvent))
  }, [])

  const finishDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => endDrag(event, false), [endDrag])
  const cancelDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => endDrag(event, true), [endDrag])

  return {
    onPointerDown: startDrag,
    onPointerMove: updateDrag,
    onPointerUp: finishDrag,
    onPointerCancel: cancelDrag,
    onLostPointerCapture: finishDrag
  }
}

type PanelMenuItem = {
  label: string
  title?: string
  disabled?: boolean
  danger?: boolean
  onSelect: () => void
}

function PanelShell({
  kind,
  children,
  menuItems = []
}: {
  kind: PanelWindowKind
  children: JSX.Element
  menuItems?: PanelMenuItem[]
}): JSX.Element {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const titles: Record<PanelWindowKind, string> = {
    playlist: '播放列表',
    lyrics: '歌词秀',
    equalizer: '均衡器'
  }
  const dragHandlers = useClassicWindowDrag(`panel-${kind}` as ClassicWindowRole)

  useEffect(() => {
    if (!isMenuOpen) return

    const closeMenu = () => setIsMenuOpen(false)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu()
      }
    }

    window.addEventListener('click', closeMenu)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isMenuOpen])

  return (
    <div className={`panel-window panel-shell panel-window-${kind}`}>
      <div className="panel-window-titlebar">
        <div className="panel-window-titlebar-drag" {...dragHandlers}>
          <Disc3 size={15} />
          <span>{titles[kind]}</span>
        </div>
        <div className="panel-window-titlebar-actions">
          {menuItems.length > 0 && (
            <div className="panel-menu-root">
              <button
                className={`icon-button ${isMenuOpen ? 'is-active' : ''}`}
                title="面板菜单"
                onClick={(event) => {
                  event.stopPropagation()
                  setIsMenuOpen((value) => !value)
                }}
              >
                <MoreVertical size={14} />
              </button>
              {isMenuOpen && (
                <div className="panel-window-menu" onClick={(event) => event.stopPropagation()}>
                  {menuItems.map((item, index) => (
                    <button
                      key={`${item.label}-${index}`}
                      className={item.danger ? 'danger' : ''}
                      title={item.title}
                      disabled={item.disabled}
                      onClick={() => {
                        if (item.disabled) return
                        item.onSelect()
                        setIsMenuOpen(false)
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button
            className="icon-button danger"
            title="关闭"
            onClick={() => {
              void window.qian.panels.toggle(kind)
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>
      {children}
    </div>
  )
}

function SyncedPanelWindow({ kind }: { kind: PanelWindowKind }): JSX.Element {
  const [snapshot, setSnapshot] = useState<PanelWindowSnapshot>(PANEL_SNAPSHOT_FALLBACK)
  const [availableSkins, setAvailableSkins] = useState<SkinManifest[]>(SKINS)
  const [playlistQuery, setPlaylistQuery] = useState('')
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([])
  const [lastSelectedTrackId, setLastSelectedTrackId] = useState<string | null>(null)
  const [focusedTrackId, setFocusedTrackId] = useState<string | null>(null)
  const [dragTrackId, setDragTrackId] = useState<string | null>(null)
  const [playlistMenu, setPlaylistMenu] = useState<{ x: number; y: number; trackId: string | null } | null>(null)
  const lyricStageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    return window.qian.panels.onUpdate(setSnapshot)
  }, [])

  useEffect(() => {
    void window.qian.skins.list().then(setAvailableSkins)
  }, [])

  useEffect(() => {
    const knownIds = new Set(snapshot.tracks.map((track) => track.id))
    setSelectedTrackIds((current) => {
      const next = current.filter((trackId) => knownIds.has(trackId))
      return next.length === current.length ? current : next
    })
    if (lastSelectedTrackId && !knownIds.has(lastSelectedTrackId)) {
      setLastSelectedTrackId(null)
    }
    if (focusedTrackId && !knownIds.has(focusedTrackId)) {
      setFocusedTrackId(null)
    }
    if (playlistMenu?.trackId && !knownIds.has(playlistMenu.trackId)) {
      setPlaylistMenu(null)
    }
  }, [focusedTrackId, lastSelectedTrackId, playlistMenu?.trackId, snapshot.tracks])

  useEffect(() => {
    if (kind !== 'lyrics' || snapshot.activeLyricIndex < 0) {
      return
    }

    lyricStageRef.current
      ?.querySelector(`[data-lyric-index="${snapshot.activeLyricIndex}"]`)
      ?.scrollIntoView({ block: 'center' })
  }, [kind, snapshot.activeLyricIndex])

  const activeTrackIndex = useMemo(
    () => snapshot.tracks.findIndex((track) => track.id === snapshot.activeTrackId),
    [snapshot.tracks, snapshot.activeTrackId]
  )
  const eqPresetOptions = useMemo(() => [...EQ_PRESETS, ...snapshot.userEqPresets], [snapshot.userEqPresets])
  const lyricDisplayPresetOptions = useMemo(
    () => [...LYRIC_DISPLAY_PRESETS, ...snapshot.userLyricDisplayPresets],
    [snapshot.userLyricDisplayPresets]
  )
  const playlistRows = useMemo(() => {
    const query = playlistQuery.trim().toLocaleLowerCase()
    return snapshot.tracks
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => {
        if (!query) return true
        return [formatTrackLine(track), track.album, track.fileName, track.ext]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query)
      })
  }, [playlistQuery, snapshot.tracks])
  const selectedTracks = selectedTrackIds.filter((trackId) => snapshot.tracks.some((track) => track.id === trackId))
  const hasSelectedTracks = selectedTracks.length > 0
  const visibleTrackIds = playlistRows.map(({ track }) => track.id)
  const currentEqPreset = eqPresetOptions.find((preset) => preset.id === snapshot.eqPresetId) || null
  const currentLyricDisplayPreset =
    lyricDisplayPresetOptions.find((preset) => preset.id === snapshot.lyricDisplayPresetId) || null
  const canRenameEqPreset = Boolean(currentEqPreset?.isUser && snapshot.eqPresetId.startsWith('user-'))
  const canRenameLyricDisplayPreset = Boolean(
    currentLyricDisplayPreset?.isUser && snapshot.lyricDisplayPresetId.startsWith('user-')
  )

  const renameCurrentEqPreset = () => {
    if (!currentEqPreset || !canRenameEqPreset) return
    const nextName = window.prompt('重命名 EQ 预设', currentEqPreset.name)
    if (nextName === null) return

    void window.qian.player.sendCommand({
      command: 'rename-eq-preset',
      presetId: currentEqPreset.id,
      presetName: nextName
    })
  }

  const renameCurrentLyricDisplayPreset = () => {
    if (!currentLyricDisplayPreset || !canRenameLyricDisplayPreset) return
    const nextName = window.prompt('重命名显示预设', currentLyricDisplayPreset.name)
    if (nextName === null) return

    void window.qian.player.sendCommand({
      command: 'rename-lyric-display-preset',
      presetId: currentLyricDisplayPreset.id,
      presetName: nextName
    })
  }

  const selectTrackRange = (anchorId: string, trackId: string) => {
    const anchorIndex = snapshot.tracks.findIndex((track) => track.id === anchorId)
    const currentIndex = snapshot.tracks.findIndex((track) => track.id === trackId)
    if (anchorIndex < 0 || currentIndex < 0) return false

    const [start, end] = [anchorIndex, currentIndex].sort((a, b) => a - b)
    setSelectedTrackIds(snapshot.tracks.slice(start, end + 1).map((track) => track.id))
    return true
  }

  const selectPlaylistTrack = (trackId: string, event: React.MouseEvent<HTMLButtonElement>) => {
    setFocusedTrackId(trackId)
    if (event.shiftKey) {
      const anchorId = lastSelectedTrackId || selectedTrackIds[selectedTrackIds.length - 1] || trackId
      if (selectTrackRange(anchorId, trackId)) {
        return
      }
    }

    if (event.metaKey || event.ctrlKey) {
      setSelectedTrackIds((current) =>
        current.includes(trackId) ? current.filter((selectedId) => selectedId !== trackId) : [...current, trackId]
      )
      setLastSelectedTrackId(trackId)
      return
    }

    setSelectedTrackIds([trackId])
    setLastSelectedTrackId(trackId)
  }

  const selectFocusedVisibleTrack = (trackId: string, extendRange: boolean) => {
    setFocusedTrackId(trackId)
    if (extendRange) {
      const anchorId = lastSelectedTrackId || selectedTrackIds[selectedTrackIds.length - 1] || trackId
      if (selectTrackRange(anchorId, trackId)) return
    }

    setSelectedTrackIds([trackId])
    setLastSelectedTrackId(trackId)
  }

  const moveSelectedTracks = (direction: 'up' | 'down' | 'top' | 'bottom') => {
    if (!hasSelectedTracks) return
    void window.qian.player.sendCommand({ command: 'move-tracks', trackIds: selectedTracks, direction })
  }

  const openPlaylistMenu = (event: React.MouseEvent, trackId: string | null) => {
    event.preventDefault()
    event.stopPropagation()
    if (trackId && !selectedTrackIds.includes(trackId)) {
      setSelectedTrackIds([trackId])
      setLastSelectedTrackId(trackId)
      setFocusedTrackId(trackId)
    }
    setPlaylistMenu({ x: event.clientX, y: event.clientY, trackId })
  }

  const runPlaylistMenuAction = (action: () => void) => {
    action()
    setPlaylistMenu(null)
  }

  const handlePlaylistKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (snapshot.tracks.length === 0) return

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      setSelectedTrackIds(visibleTrackIds)
      setLastSelectedTrackId(visibleTrackIds[0] || null)
      setFocusedTrackId(visibleTrackIds[0] || null)
      return
    }

    if (event.key === 'Escape') {
      setPlaylistMenu(null)
      setSelectedTrackIds([])
      return
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (hasSelectedTracks) {
        event.preventDefault()
        void window.qian.player.sendCommand({ command: 'remove-tracks', trackIds: selectedTracks })
      }
      return
    }

    if (event.key === 'Enter') {
      const playId = focusedTrackId || selectedTracks[0] || snapshot.activeTrackId
      if (playId) {
        event.preventDefault()
        void window.qian.player.sendCommand({ command: 'play-track', trackId: playId })
      }
      return
    }

    if (event.altKey && event.key === 'ArrowUp') {
      event.preventDefault()
      moveSelectedTracks('up')
      return
    }

    if (event.altKey && event.key === 'ArrowDown') {
      event.preventDefault()
      moveSelectedTracks('down')
      return
    }

    const currentId = focusedTrackId || selectedTracks[selectedTracks.length - 1] || snapshot.activeTrackId || visibleTrackIds[0]
    const currentVisibleIndex = Math.max(0, visibleTrackIds.indexOf(currentId || ''))
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? visibleTrackIds.length - 1
            : clamp(currentVisibleIndex + (event.key === 'ArrowUp' ? -1 : 1), 0, visibleTrackIds.length - 1)
      const nextId = visibleTrackIds[nextIndex]
      if (nextId) {
        selectFocusedVisibleTrack(nextId, event.shiftKey)
      }
    }
  }

  const dropPlaylistTrack = (event: React.DragEvent<HTMLButtonElement>, targetTrackId: string) => {
    event.preventDefault()
    if (!dragTrackId || dragTrackId === targetTrackId) {
      setDragTrackId(null)
      return
    }

    const bounds = event.currentTarget.getBoundingClientRect()
    void window.qian.player.sendCommand({
      command: 'move-track',
      trackId: dragTrackId,
      targetTrackId,
      insertAfter: event.clientY > bounds.top + bounds.height / 2
    })
    setDragTrackId(null)
  }

  const menuPlayTrackId = focusedTrackId || selectedTracks[0] || snapshot.activeTrackId
  const playlistPanelMenuItems: PanelMenuItem[] = [
    { label: '打开文件', onSelect: () => void window.qian.player.sendCommand({ command: 'open-files' }) },
    { label: '打开目录', onSelect: () => void window.qian.player.sendCommand({ command: 'open-folder' }) },
    { label: '导入列表', onSelect: () => void window.qian.player.sendCommand({ command: 'import-playlist' }) },
    {
      label: '导出列表',
      disabled: snapshot.tracks.length === 0,
      onSelect: () => void window.qian.player.sendCommand({ command: 'export-playlist' })
    },
    {
      label: '播放选中',
      disabled: !menuPlayTrackId,
      onSelect: () => {
        if (menuPlayTrackId) {
          void window.qian.player.sendCommand({ command: 'play-track', trackId: menuPlayTrackId })
        }
      }
    },
    { label: '选中上移', disabled: !hasSelectedTracks, onSelect: () => moveSelectedTracks('up') },
    { label: '选中下移', disabled: !hasSelectedTracks, onSelect: () => moveSelectedTracks('down') },
    { label: '选中置顶', disabled: !hasSelectedTracks, onSelect: () => moveSelectedTracks('top') },
    { label: '选中置底', disabled: !hasSelectedTracks, onSelect: () => moveSelectedTracks('bottom') },
    {
      label: '删除选中',
      danger: true,
      disabled: !hasSelectedTracks,
      onSelect: () => void window.qian.player.sendCommand({ command: 'remove-tracks', trackIds: selectedTracks })
    },
    {
      label: '清空列表',
      danger: true,
      disabled: snapshot.tracks.length === 0,
      onSelect: () => void window.qian.player.sendCommand({ command: 'clear-playlist' })
    }
  ]
  const lyricsPanelMenuItems: PanelMenuItem[] = [
    { label: '显示桌面歌词', onSelect: () => void window.qian.player.sendCommand({ command: 'show-desktop-lyrics' }) },
    {
      label: snapshot.desktopLyricsLocked ? '解锁桌面歌词' : '锁定桌面歌词',
      onSelect: () =>
        void window.qian.player.sendCommand({
          command: 'set-desktop-lyrics-locked',
          desktopLyricsLocked: !snapshot.desktopLyricsLocked
        })
    },
    { label: '偏移 -0.2s', onSelect: () => void window.qian.player.sendCommand({ command: 'adjust-lyric-offset', lyricDelta: -0.2 }) },
    { label: '偏移 +0.2s', onSelect: () => void window.qian.player.sendCommand({ command: 'adjust-lyric-offset', lyricDelta: 0.2 }) },
    { label: '偏移归零', onSelect: () => void window.qian.player.sendCommand({ command: 'set-lyric-offset', lyricOffset: 0 }) },
    {
      label: '字号减小',
      onSelect: () =>
        void window.qian.player.sendCommand({
          command: 'set-lyric-font-scale',
          lyricFontScale: clamp(snapshot.lyricFontScale - 0.05, MIN_LYRIC_FONT_SCALE, MAX_LYRIC_FONT_SCALE)
        })
    },
    {
      label: '字号增大',
      onSelect: () =>
        void window.qian.player.sendCommand({
          command: 'set-lyric-font-scale',
          lyricFontScale: clamp(snapshot.lyricFontScale + 0.05, MIN_LYRIC_FONT_SCALE, MAX_LYRIC_FONT_SCALE)
        })
    },
    { label: '保存显示预设', onSelect: () => void window.qian.player.sendCommand({ command: 'save-lyric-display-preset' }) },
    { label: '重命名显示预设', disabled: !canRenameLyricDisplayPreset, onSelect: renameCurrentLyricDisplayPreset },
    {
      label: '删除显示预设',
      danger: true,
      disabled: !snapshot.lyricDisplayPresetId.startsWith('user-'),
      onSelect: () =>
        void window.qian.player.sendCommand({
          command: 'delete-lyric-display-preset',
          presetId: snapshot.lyricDisplayPresetId
        })
    }
  ]
  const equalizerPanelMenuItems: PanelMenuItem[] = [
    {
      label: snapshot.eqEnabled ? '旁路均衡器' : '启用均衡器',
      onSelect: () => void window.qian.player.sendCommand({ command: 'set-eq-enabled', enabled: !snapshot.eqEnabled })
    },
    {
      label: `频谱: ${snapshot.eqAnalyzerMode === 'spectrum' ? '经典' : snapshot.eqAnalyzerMode === 'mirror' ? '镜像' : '点阵'}`,
      onSelect: () =>
        void window.qian.player.sendCommand({
          command: 'set-eq-analyzer-mode',
          eqAnalyzerMode:
            snapshot.eqAnalyzerMode === 'spectrum' ? 'mirror' : snapshot.eqAnalyzerMode === 'mirror' ? 'dots' : 'spectrum'
        })
    },
    {
      label: snapshot.eqPeakHoldEnabled ? '关闭峰值保持' : '开启峰值保持',
      onSelect: () =>
        void window.qian.player.sendCommand({
          command: 'set-eq-peak-hold-enabled',
          eqPeakHoldEnabled: !snapshot.eqPeakHoldEnabled
        })
    },
    { label: '重置均衡器', onSelect: () => void window.qian.player.sendCommand({ command: 'reset-eq' }) },
    { label: '保存 EQ 预设', onSelect: () => void window.qian.player.sendCommand({ command: 'save-eq-preset' }) },
    { label: '重命名 EQ 预设', disabled: !canRenameEqPreset, onSelect: renameCurrentEqPreset },
    {
      label: '删除 EQ 预设',
      danger: true,
      disabled: !snapshot.eqPresetId.startsWith('user-'),
      onSelect: () => void window.qian.player.sendCommand({ command: 'delete-eq-preset', presetId: snapshot.eqPresetId })
    },
    { label: snapshot.isPlaying ? '暂停播放' : '开始播放', onSelect: () => void window.qian.player.sendCommand({ command: 'toggle-play' }) },
    { label: '显示桌面歌词', onSelect: () => void window.qian.player.sendCommand({ command: 'show-desktop-lyrics' }) }
  ]

  if (kind === 'playlist') {
    return (
      <div className={`app window-shell ${getSkinClassName(snapshot.skin, availableSkins)}`} style={getSkinShellStyle(snapshot.skin, availableSkins)}>
        <PanelShell kind="playlist" menuItems={playlistPanelMenuItems}>
          <div className="floating-playlist">
            <div className="panel-window-toolbar">
              <button className="tool-button" onClick={() => void window.qian.player.sendCommand({ command: 'open-files' })}>
                <Plus size={15} />
                <span>文件</span>
              </button>
              <button className="tool-button" onClick={() => void window.qian.player.sendCommand({ command: 'import-playlist' })}>
                <ListMusic size={15} />
                <span>导入</span>
              </button>
              <button className="tool-button" onClick={() => void window.qian.player.sendCommand({ command: 'export-playlist' })}>
                <Album size={15} />
                <span>导出</span>
              </button>
              <button className="icon-button" title="上移" disabled={!hasSelectedTracks} onClick={() => moveSelectedTracks('up')}>
                <ArrowUp size={15} />
              </button>
              <button className="icon-button" title="下移" disabled={!hasSelectedTracks} onClick={() => moveSelectedTracks('down')}>
                <ArrowDown size={15} />
              </button>
              <button
                className="icon-button danger"
                title="删除选中"
                disabled={!hasSelectedTracks}
                onClick={() => void window.qian.player.sendCommand({ command: 'remove-tracks', trackIds: selectedTracks })}
              >
                <X size={15} />
              </button>
              <button className="icon-button" title="清空" onClick={() => void window.qian.player.sendCommand({ command: 'clear-playlist' })}>
                <Trash2 size={15} />
              </button>
            </div>
            <label className="search-row playlist-search">
              <Search size={14} />
              <input
                value={playlistQuery}
                onChange={(event) => setPlaylistQuery(event.currentTarget.value)}
                placeholder="搜索播放列表"
              />
              <span>{playlistRows.length}/{snapshot.tracks.length}</span>
            </label>
            <div
              className="floating-track-list"
              tabIndex={0}
              onClick={() => setPlaylistMenu(null)}
              onKeyDown={handlePlaylistKeyDown}
              onContextMenu={(event) => openPlaylistMenu(event, null)}
            >
              {snapshot.tracks.length === 0 ? (
                <div className="empty-state playlist-empty-state">
                  <Music size={24} />
                  <strong>暂无曲目</strong>
                  <span>拖入本地音乐，或从这里开始。</span>
                  <div className="empty-state-actions">
                    <button
                      className="tool-button"
                      onClick={() => void window.qian.player.sendCommand({ command: 'open-files' })}
                    >
                      <Plus size={13} />
                      <span>文件</span>
                    </button>
                    <button
                      className="tool-button"
                      onClick={() => void window.qian.player.sendCommand({ command: 'open-folder' })}
                    >
                      <FolderOpen size={13} />
                      <span>目录</span>
                    </button>
                    <button
                      className="tool-button"
                      onClick={() => void window.qian.player.sendCommand({ command: 'import-playlist' })}
                    >
                      <ListMusic size={13} />
                      <span>列表</span>
                    </button>
                  </div>
                </div>
              ) : playlistRows.length === 0 ? (
                <div className="empty-state">无匹配曲目</div>
              ) : (
                playlistRows.map(({ track, index }) => (
                  <button
                    key={track.id}
                    draggable
                    className={`track-row ${
                      track.id === snapshot.activeTrackId ? 'is-active' : ''
                    } ${selectedTrackIds.includes(track.id) ? 'is-selected' : ''} ${
                      dragTrackId === track.id ? 'is-dragging' : ''
                    } ${focusedTrackId === track.id ? 'is-focused' : ''
                    } ${index === activeTrackIndex - 1 ? 'is-prev' : ''} ${index === activeTrackIndex + 1 ? 'is-next' : ''}`}
                    onClick={(event) => selectPlaylistTrack(track.id, event)}
                    onDoubleClick={() => void window.qian.player.sendCommand({ command: 'play-track', trackId: track.id })}
                    onContextMenu={(event) => openPlaylistMenu(event, track.id)}
                    onDragStart={(event) => {
                      setDragTrackId(track.id)
                      event.dataTransfer.setData('text/plain', track.id)
                      event.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => dropPlaylistTrack(event, track.id)}
                    onDragEnd={() => setDragTrackId(null)}
                  >
                    <span className="track-number">{String(index + 1).padStart(2, '0')}</span>
                    <span className="track-info">
                      <strong>{formatTrackLine(track)}</strong>
                      <small>{track.album || track.fileName}</small>
                    </span>
                    <span className="track-time">{formatTime(track.duration)}</span>
                    <span
                      className="row-remove"
                      onClick={(event) => {
                        event.stopPropagation()
                        void window.qian.player.sendCommand({ command: 'remove-track', trackId: track.id })
                      }}
                    >
                      <X size={13} />
                    </span>
                  </button>
                ))
              )}
              {playlistMenu ? (
                <div
                  className="playlist-context-menu"
                  style={{ left: playlistMenu.x, top: playlistMenu.y }}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    onClick={() =>
                      runPlaylistMenuAction(() => {
                        const playId = playlistMenu.trackId || selectedTracks[0] || snapshot.activeTrackId
                        if (playId) void window.qian.player.sendCommand({ command: 'play-track', trackId: playId })
                      })
                    }
                  >
                    播放
                  </button>
                  <button onClick={() => runPlaylistMenuAction(() => moveSelectedTracks('up'))} disabled={!hasSelectedTracks}>
                    上移
                  </button>
                  <button onClick={() => runPlaylistMenuAction(() => moveSelectedTracks('down'))} disabled={!hasSelectedTracks}>
                    下移
                  </button>
                  <button onClick={() => runPlaylistMenuAction(() => moveSelectedTracks('top'))} disabled={!hasSelectedTracks}>
                    置顶
                  </button>
                  <button onClick={() => runPlaylistMenuAction(() => moveSelectedTracks('bottom'))} disabled={!hasSelectedTracks}>
                    置底
                  </button>
                  <button
                    className="danger"
                    onClick={() =>
                      runPlaylistMenuAction(() => {
                        if (hasSelectedTracks) {
                          void window.qian.player.sendCommand({ command: 'remove-tracks', trackIds: selectedTracks })
                        }
                      })
                    }
                    disabled={!hasSelectedTracks}
                  >
                    删除选中
                  </button>
                  <button
                    className="danger"
                    onClick={() => runPlaylistMenuAction(() => void window.qian.player.sendCommand({ command: 'clear-playlist' }))}
                  >
                    清空列表
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </PanelShell>
      </div>
    )
  }

  if (kind === 'lyrics') {
    return (
      <div className={`app window-shell ${getSkinClassName(snapshot.skin, availableSkins)}`} style={getSkinShellStyle(snapshot.skin, availableSkins)}>
        <PanelShell kind="lyrics" menuItems={lyricsPanelMenuItems}>
          <div className="floating-lyrics">
            <div className="panel-window-toolbar lyric-tools">
              <button
                className="tool-button"
                onClick={() => void window.qian.player.sendCommand({ command: 'adjust-lyric-offset', lyricDelta: -0.2 })}
              >
                <Minus size={14} />
                <span>0.2s</span>
              </button>
              <span className="toolbar-value">偏移 {snapshot.lyricOffset >= 0 ? '+' : ''}{snapshot.lyricOffset.toFixed(1)}s</span>
              <button
                className="tool-button"
                onClick={() => void window.qian.player.sendCommand({ command: 'adjust-lyric-offset', lyricDelta: 0.2 })}
              >
                <Plus size={14} />
                <span>0.2s</span>
              </button>
              <button
                className="tool-button"
                onClick={() => void window.qian.player.sendCommand({ command: 'set-lyric-offset', lyricOffset: 0 })}
              >
                <span>归零</span>
              </button>
              <button
                className="tool-button"
                onClick={() =>
                  void window.qian.player.sendCommand({
                    command: 'set-lyric-font-scale',
                    lyricFontScale: clamp(snapshot.lyricFontScale - 0.05, MIN_LYRIC_FONT_SCALE, MAX_LYRIC_FONT_SCALE)
                  })
                }
              >
                <span>A-</span>
              </button>
              <button
                className="tool-button"
                onClick={() =>
                  void window.qian.player.sendCommand({
                    command: 'set-lyric-font-scale',
                    lyricFontScale: clamp(snapshot.lyricFontScale + 0.05, MIN_LYRIC_FONT_SCALE, MAX_LYRIC_FONT_SCALE)
                  })
                }
              >
                <span>A+</span>
              </button>
              <select
                className="preset-select display-preset-select"
                value={snapshot.lyricDisplayPresetId}
                onChange={(event) =>
                  void window.qian.player.sendCommand({
                    command: 'apply-lyric-display-preset',
                    lyricDisplayPresetId: event.currentTarget.value as LyricDisplayPresetId
                  })
                }
              >
                {lyricDisplayPresetOptions.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <button
                className="tool-button"
                onClick={() =>
                  void window.qian.player.sendCommand({
                    command: 'save-lyric-display-preset'
                  })
                }
              >
                <span>存显示</span>
              </button>
              <button
                className="icon-button"
                title="重命名当前显示预设"
                disabled={!canRenameLyricDisplayPreset}
                onClick={renameCurrentLyricDisplayPreset}
              >
                <Pencil size={14} />
              </button>
              <button
                className="icon-button danger"
                title="删除当前显示预设"
                disabled={!snapshot.lyricDisplayPresetId.startsWith('user-')}
                onClick={() =>
                  void window.qian.player.sendCommand({
                    command: 'delete-lyric-display-preset',
                    presetId: snapshot.lyricDisplayPresetId
                  })
                }
              >
                <Trash2 size={14} />
              </button>
            </div>
            <div className="visual-preset-strip lyric-preset-strip">
              {lyricDisplayPresetOptions.map((preset) => (
                <button
                  key={preset.id}
                  className={`visual-preset-card lyric-preset-card ${
                    snapshot.lyricDisplayPresetId === preset.id ? 'is-active' : ''
                  }`}
                  onClick={() =>
                    void window.qian.player.sendCommand({
                      command: 'apply-lyric-display-preset',
                      lyricDisplayPresetId: preset.id
                    })
                  }
                >
                  <span>{preset.name}</span>
                  <strong
                    style={
                      {
                        fontSize: `${Math.round(10 * preset.lyricFontScale)}px`,
                        opacity: preset.desktopLyricsOpacity
                      } as React.CSSProperties
                    }
                  >
                    词
                  </strong>
                  <small>
                    {Math.round(preset.lyricFontScale * 100)}% · {Math.round(preset.desktopLyricsOpacity * 100)}%
                    {preset.desktopLyricsLocked ? ' · 锁' : ''}
                  </small>
                </button>
              ))}
            </div>
            <div className="floating-now-playing">
              <strong>{snapshot.title}</strong>
              <span>{snapshot.artist || '本地音乐'}</span>
            </div>
            <div
              ref={lyricStageRef}
              className="lyrics-stage"
              style={{ '--lyric-font-scale': snapshot.lyricFontScale } as React.CSSProperties}
            >
              {snapshot.lyrics.length === 0 ? (
                <div className="empty-state">{snapshot.title}</div>
              ) : (
                snapshot.lyrics.map((line, index) => (
                  <button
                    key={`${line.time}-${index}`}
                    className={`lyric-line ${index === snapshot.activeLyricIndex ? 'is-active' : ''} ${
                      index === snapshot.activeLyricIndex - 1 ? 'is-prev' : ''
                    } ${index === snapshot.activeLyricIndex + 1 ? 'is-next' : ''}`}
                    data-lyric-index={index}
                    onClick={() => void window.qian.player.sendCommand({ command: 'seek', seekTime: line.time })}
                  >
                    {line.text || '...'}
                  </button>
                ))
              )}
            </div>
          </div>
        </PanelShell>
      </div>
    )
  }

  return (
    <div className={`app window-shell ${getSkinClassName(snapshot.skin, availableSkins)}`} style={getSkinShellStyle(snapshot.skin, availableSkins)}>
      <PanelShell kind="equalizer" menuItems={equalizerPanelMenuItems}>
        <div className={`floating-eq ${snapshot.eqEnabled ? '' : 'is-eq-disabled'}`}>
          <div className="panel-window-toolbar">
            <button
              className={`tool-button ${snapshot.eqEnabled ? 'is-active' : ''}`}
              title={snapshot.eqEnabled ? '旁路均衡器' : '启用均衡器'}
              onClick={() =>
                void window.qian.player.sendCommand({ command: 'set-eq-enabled', enabled: !snapshot.eqEnabled })
              }
            >
              <Check size={14} />
              <span>{snapshot.eqEnabled ? '启用' : '旁路'}</span>
            </button>
            <select
              className="preset-select"
              value={snapshot.eqPresetId}
              onChange={(event) =>
                void window.qian.player.sendCommand({
                  command: 'apply-eq-preset',
                  eqPresetId: event.currentTarget.value as EqualizerPresetId
                })
              }
            >
                {eqPresetOptions.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
                <option value="custom">自定</option>
            </select>
            <label className="preamp-control">
              <span>
                前置 {snapshot.eqPreamp > 0 ? '+' : ''}
                {snapshot.eqPreamp.toFixed(0)}
              </span>
              <input
                type="range"
                min={-12}
                max={12}
                step={1}
                value={snapshot.eqPreamp}
                onChange={(event) =>
                  void window.qian.player.sendCommand({
                    command: 'set-eq-preamp',
                    preamp: Number(event.currentTarget.value)
                  })
                }
              />
            </label>
            <button
              className="tool-button"
              title="重置均衡器"
              onClick={() => void window.qian.player.sendCommand({ command: 'reset-eq' })}
            >
              <SlidersHorizontal size={15} />
              <span>重置</span>
            </button>
            <button
              className="tool-button"
              title="保存 EQ 预设"
              onClick={() => void window.qian.player.sendCommand({ command: 'save-eq-preset' })}
            >
              <Plus size={14} />
              <span>存EQ</span>
            </button>
            <button
              className="icon-button"
              title="重命名当前 EQ 预设"
              disabled={!canRenameEqPreset}
              onClick={renameCurrentEqPreset}
            >
              <Pencil size={14} />
            </button>
            <button
              className="icon-button danger"
              title="删除当前 EQ 预设"
              disabled={!snapshot.eqPresetId.startsWith('user-')}
              onClick={() =>
                void window.qian.player.sendCommand({ command: 'delete-eq-preset', presetId: snapshot.eqPresetId })
              }
            >
              <Trash2 size={14} />
            </button>
            <button
              className="tool-button"
              title={snapshot.isPlaying ? '暂停播放' : '开始播放'}
              onClick={() => void window.qian.player.sendCommand({ command: 'toggle-play' })}
            >
              {snapshot.isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
              <span>{snapshot.isPlaying ? '暂停' : '播放'}</span>
            </button>
            <select
              className="preset-select analyzer-mode-select"
              value={snapshot.eqAnalyzerMode}
              onChange={(event) =>
                void window.qian.player.sendCommand({
                  command: 'set-eq-analyzer-mode',
                  eqAnalyzerMode: event.currentTarget.value as EqAnalyzerMode
                })
              }
            >
              <option value="spectrum">频谱</option>
              <option value="mirror">镜像</option>
              <option value="dots">点阵</option>
            </select>
            <button
              className={`tool-button ${snapshot.eqPeakHoldEnabled ? 'is-active' : ''}`}
              title={snapshot.eqPeakHoldEnabled ? '关闭峰值保持' : '开启峰值保持'}
              onClick={() =>
                void window.qian.player.sendCommand({
                  command: 'set-eq-peak-hold-enabled',
                  eqPeakHoldEnabled: !snapshot.eqPeakHoldEnabled
                })
              }
            >
              <AudioLines size={14} />
              <span>Peak</span>
            </button>
          </div>
          <div className="visual-preset-strip eq-preset-strip">
            {eqPresetOptions.map((preset) => (
              <button
                key={preset.id}
                className={`visual-preset-card eq-preset-card ${snapshot.eqPresetId === preset.id ? 'is-active' : ''}`}
                title={formatPresetPreamp(preset.preamp)}
                onClick={() =>
                  void window.qian.player.sendCommand({
                    command: 'apply-eq-preset',
                    eqPresetId: preset.id
                  })
                }
              >
                <span>{preset.name}</span>
                <div className="eq-preset-bars" aria-hidden="true">
                  {EQ_FREQUENCIES.map((frequency, index) => {
                    const gain = preset.gains[index] ?? 0
                    return (
                      <i
                        key={frequency}
                        className={gain < 0 ? 'is-negative' : ''}
                        style={{ height: getPresetBarHeight(gain) }}
                      />
                    )
                  })}
                </div>
                <small>{preset.isUser ? '用户' : '内置'}{formatPresetPreamp(preset.preamp) ? ` · ${formatPresetPreamp(preset.preamp)}` : ''}</small>
              </button>
            ))}
            <button
              className={`visual-preset-card eq-preset-card ${snapshot.eqPresetId === CUSTOM_EQ_PRESET_ID ? 'is-active' : ''}`}
              onClick={() =>
                void window.qian.player.sendCommand({
                  command: 'apply-eq-preset',
                  eqPresetId: CUSTOM_EQ_PRESET_ID
                })
              }
            >
              <span>自定</span>
              <div className="eq-preset-bars" aria-hidden="true">
                {snapshot.eqBands.map((band) => (
                  <i
                    key={band.frequency}
                    className={band.gain < 0 ? 'is-negative' : ''}
                    style={{ height: getPresetBarHeight(band.gain) }}
                  />
                ))}
              </div>
              <small>{snapshot.eqEnabled ? '当前' : '旁路'}</small>
            </button>
          </div>
          <div className={`eq-analyzer-panel mode-${snapshot.eqAnalyzerMode}`} aria-label="EQ analyzer">
            <div className="eq-analyzer-bars">
              {Array.from({ length: ANALYZER_BAND_COUNT }).map((_, index) => {
                const level = snapshot.eqAnalyzerLevels[index] ?? 0
                const peak = snapshot.eqAnalyzerPeaks[index] ?? 0
                return (
                  <span
                    key={index}
                    style={
                      {
                        '--level': `${Math.max(6, Math.round(level * 100))}%`,
                        '--peak': `${Math.max(6, Math.round(peak * 100))}%`
                      } as React.CSSProperties
                    }
                  >
                    <i />
                    {snapshot.eqPeakHoldEnabled && <b />}
                  </span>
                )
              })}
            </div>
            <div className="eq-analyzer-meta">
              <span>
                {snapshot.isPlaying
                  ? snapshot.eqAnalyzerMode === 'spectrum'
                    ? 'SPECTRUM'
                    : snapshot.eqAnalyzerMode === 'mirror'
                      ? 'MIRROR'
                      : 'DOTS'
                  : 'IDLE'}
              </span>
              <small>{snapshot.eqPeakHoldEnabled ? 'PEAK HOLD' : snapshot.eqEnabled ? 'EQ ON' : 'BYPASS'}</small>
            </div>
          </div>
          <div className="eq-grid">
            {snapshot.eqBands.map((band, index) => (
              <label key={band.frequency} className="eq-band">
                <span>{band.gain > 0 ? `+${band.gain.toFixed(0)}` : band.gain.toFixed(0)}</span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={band.gain}
                  disabled={!snapshot.eqEnabled}
                  onChange={(event) =>
                    void window.qian.player.sendCommand({
                      command: 'set-eq-band',
                      bandIndex: index,
                      gain: Number(event.currentTarget.value)
                    })
                  }
                />
                <small>{band.frequency >= 1000 ? `${band.frequency / 1000}k` : band.frequency}</small>
              </label>
            ))}
          </div>
        </div>
      </PanelShell>
    </div>
  )
}

export function App(): JSX.Element {
  if (window.location.hash === '#desktop-lyrics') {
    return <DesktopLyricsWindow />
  }

  if (window.location.hash === '#panel-playlist') {
    return <SyncedPanelWindow kind="playlist" />
  }

  if (window.location.hash === '#panel-lyrics') {
    return <SyncedPanelWindow kind="lyrics" />
  }

  if (window.location.hash === '#panel-equalizer') {
    return <SyncedPanelWindow kind="equalizer" />
  }

  const initialState = useMemo(loadStoredState, [])
  const [tracks, setTracks] = useState<AudioTrack[]>(initialState.tracks)
  const [activeTrackId, setActiveTrackId] = useState<string | null>(initialState.activeTrackId)
  const [skin, setSkin] = useState<SkinId>(initialState.skin)
  const [availableSkins, setAvailableSkins] = useState<SkinManifest[]>(SKINS)
  const [skinImportResult, setSkinImportResult] = useState<SkinImportResult | null>(null)
  const [isSkinInstallerOpen, setIsSkinInstallerOpen] = useState(false)
  const [layoutPresets, setLayoutPresets] = useState<ClassicLayoutPreset[]>([])
  const [selectedLayoutPresetId, setSelectedLayoutPresetId] = useState('')
  const [layoutPresetStatus, setLayoutPresetStatus] = useState<LayoutPresetStatus | null>(null)
  const [volume, setVolume] = useState(initialState.volume)
  const [balance, setBalance] = useState(initialState.balance)
  const [mode, setMode] = useState<PlaybackMode>(initialState.mode)
  const [eqBands, setEqBands] = useState<EqualizerBand[]>(initialState.eqBands)
  const [eqEnabled, setEqEnabled] = useState(initialState.eqEnabled ?? true)
  const [eqPresetId, setEqPresetId] = useState<EqualizerPresetId>(initialState.eqPresetId ?? 'flat')
  const [eqPreamp, setEqPreamp] = useState(initialState.eqPreamp ?? 0)
  const [userEqPresets, setUserEqPresets] = useState<EqualizerPreset[]>(initialState.userEqPresets ?? [])
  const [eqAnalyzerMode, setEqAnalyzerMode] = useState<EqAnalyzerMode>(initialState.eqAnalyzerMode ?? 'spectrum')
  const [eqPeakHoldEnabled, setEqPeakHoldEnabled] = useState(initialState.eqPeakHoldEnabled ?? false)
  const [eqAnalyzerLevels, setEqAnalyzerLevels] = useState<number[]>(() =>
    Array.from({ length: ANALYZER_BAND_COUNT }, () => 0)
  )
  const [eqAnalyzerPeaks, setEqAnalyzerPeaks] = useState<number[]>(() =>
    Array.from({ length: ANALYZER_BAND_COUNT }, () => 0)
  )
  const [currentTime, setCurrentTime] = useState(initialState.lastPosition)
  const [duration, setDuration] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [lyrics, setLyrics] = useState<LyricLine[]>([])
  const [lyricOffset, setLyricOffset] = useState(initialState.lyricOffset)
  const [lyricFontScale, setLyricFontScale] = useState(initialState.lyricFontScale ?? 1)
  const [lyricDisplayPresetId, setLyricDisplayPresetId] = useState<LyricDisplayPresetId>(
    initialState.lyricDisplayPresetId ?? 'standard'
  )
  const [userLyricDisplayPresets, setUserLyricDisplayPresets] = useState<LyricDisplayPreset[]>(
    initialState.userLyricDisplayPresets ?? []
  )
  const [desktopLyricsOpacity, setDesktopLyricsOpacity] = useState(initialState.desktopLyricsOpacity ?? 0.92)
  const [desktopLyricsLocked, setDesktopLyricsLocked] = useState(initialState.desktopLyricsLocked ?? false)
  const [conversionFormat, setConversionFormat] = useState<ConversionFormat>('wav')
  const [conversionEncoderPresetId, setConversionEncoderPresetId] = useState<ConversionEncoderPresetId>(
    DEFAULT_ENCODER_PRESET_BY_FORMAT.wav
  )
  const [conversionStatus, setConversionStatus] = useState('')
  const [conversionNamingTemplate, setConversionNamingTemplate] = useState(DEFAULT_CONVERSION_NAMING_TEMPLATE)
  const [conversionQueue, setConversionQueue] = useState<ConversionQueueSnapshot | null>(null)
  const [conversionHistory, setConversionHistory] = useState<ConversionHistoryEntry[]>([])
  const [conversionHistoryExpanded, setConversionHistoryExpanded] = useState(false)
  const [conversionProgressTick, setConversionProgressTick] = useState(0)
  const [isConverterPanelOpen, setIsConverterPanelOpen] = useState(false)
  const [isAlwaysOnTop, setIsAlwaysOnTop] = useState(false)
  const [showMini, setShowMini] = useState(initialState.showMini)
  const [panelVisibility, setPanelVisibility] = useState<Record<PanelWindowKind, boolean>>(createDefaultPanelVisibility)
  const [hasHydratedSettings, setHasHydratedSettings] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const filtersRef = useRef<BiquadFilterNode[]>([])
  const preampRef = useRef<GainNode | null>(null)
  const pannerRef = useRef<StereoPannerNode | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const analyserFrameRef = useRef<number | null>(null)
  const analyserDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null)
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null)
  const pendingInitialSeekRef = useRef<number | null>(initialState.lastPosition || null)

  const activeTrack = tracks.find((track) => track.id === activeTrackId) || tracks[0] || null
  const activeIndex = activeTrack ? tracks.findIndex((track) => track.id === activeTrack.id) : -1
  const activeCueStart = activeTrack?.cueStart ?? 0
  const activeCueEnd = activeTrack?.cueEnd
  const displayedDuration =
    activeTrack?.duration && activeTrack.duration > 0 ? activeTrack.duration : Math.max(duration - activeCueStart, 0)
  const isBatchConverting = conversionQueue?.status === 'running' || conversionQueue?.status === 'canceling'
  const conversionQueueLabel = useMemo(() => {
    if (!conversionQueue || conversionQueue.status === 'idle') {
      return '批量'
    }

    if (conversionQueue.status === 'canceling') {
      return '停止中'
    }

    if (conversionQueue.status === 'running') {
      return `${conversionQueue.completed + conversionQueue.failed}/${conversionQueue.total}`
    }

    if (conversionQueue.status === 'canceled') {
      return '已停止'
    }

    if (conversionQueue.status === 'failed') {
      return '批量失败'
    }

    return conversionQueue.failed > 0 ? `失败${conversionQueue.failed}` : '完成'
  }, [conversionQueue])
  const conversionQueueTitle = useMemo(() => {
    if (!conversionQueue || conversionQueue.status === 'idle') {
      return '批量转换播放列表'
    }

    const base = `批量转换 ${conversionQueue.completed}/${conversionQueue.total}`
    if (conversionQueue.outputDir) {
      return `${base} -> ${conversionQueue.outputDir}`
    }
    return base
  }, [conversionQueue])
  const latestConversionHistory = conversionHistory[0] || null
  const retryableConversionItems = useMemo(() => {
    return conversionQueue?.items.filter((item) => item.status === 'failed' || item.status === 'canceled') ?? []
  }, [conversionQueue])
  const latestHistoryRetryableItems = useMemo(() => {
    return latestConversionHistory?.items.filter((item) => item.status === 'failed' || item.status === 'canceled') ?? []
  }, [latestConversionHistory])
  const canRetryConversion =
    !isBatchConverting &&
    Boolean(
      (retryableConversionItems.length > 0 && conversionQueue?.format && conversionQueue.outputDir) ||
        (latestHistoryRetryableItems.length > 0 && latestConversionHistory?.format && latestConversionHistory.outputDir)
    )
  const conversionRevealPath = useMemo(() => {
    const queueDoneItem = [...(conversionQueue?.items ?? [])].reverse().find((item) => item.status === 'done')
    if (queueDoneItem?.outputPath) {
      return queueDoneItem.outputPath
    }

    if (conversionQueue?.outputDir) {
      return conversionQueue.outputDir
    }

    const historyDoneItem = [...(latestConversionHistory?.items ?? [])].reverse().find((item) => item.status === 'done')
    return historyDoneItem?.outputPath || latestConversionHistory?.outputDir || null
  }, [conversionQueue, latestConversionHistory])
  const conversionActivityLabel = useMemo(() => {
    if (conversionQueue && conversionQueue.status !== 'idle') {
      const format = conversionQueue.format?.toUpperCase() || '转换'
      if (conversionQueue.status === 'running') {
        return `${format} ${conversionQueue.completed + conversionQueue.failed}/${conversionQueue.total}`
      }
      if (conversionQueue.status === 'canceling') {
        return `${format} 停止中`
      }
      if (conversionQueue.status === 'canceled') {
        return `${format} 已停止 ${conversionQueue.completed}/${conversionQueue.total}`
      }
      if (conversionQueue.status === 'failed') {
        return `${format} 批量失败`
      }
      return `${format} 完成 ${conversionQueue.completed}/${conversionQueue.total}`
    }

    if (latestConversionHistory) {
      const format = latestConversionHistory.format?.toUpperCase() || '转换'
      const clock = formatHistoryClock(latestConversionHistory.finishedAt)
      return `上次 ${format} ${latestConversionHistory.completed}/${latestConversionHistory.total}${clock ? ` ${clock}` : ''}`
    }

    return ''
  }, [conversionQueue, latestConversionHistory])
  const conversionHistoryRows = useMemo(() => conversionHistory.slice(0, 3), [conversionHistory])
  const converterPanelHistoryRows = useMemo(() => conversionHistory.slice(0, 6), [conversionHistory])
  const conversionEncoderPresetOptions = useMemo(() => CONVERSION_ENCODER_PRESETS[conversionFormat], [conversionFormat])
  const conversionProgressEstimate = useMemo(
    () => getConversionProgressEstimate(conversionQueue),
    [conversionProgressTick, conversionQueue]
  )
  const selectedSkinManifest = useMemo(
    () => availableSkins.find((item) => item.id === skin) || availableSkins[0] || SKINS[0],
    [availableSkins, skin]
  )
  const selectedLayoutPreset = useMemo(
    () => layoutPresets.find((preset) => preset.id === selectedLayoutPresetId) || null,
    [layoutPresets, selectedLayoutPresetId]
  )
  const layoutPreviewRects = useMemo(() => createLayoutPreviewRects(selectedLayoutPreset), [selectedLayoutPreset])

  const activeLyricIndex = useMemo(() => {
    if (lyrics.length === 0) return -1
    const lyricTime = currentTime + lyricOffset + activeCueStart
    let index = 0
    for (let i = 0; i < lyrics.length; i += 1) {
      if (lyrics[i].time <= lyricTime) {
        index = i
      } else {
        break
      }
    }
    return index
  }, [activeCueStart, currentTime, lyricOffset, lyrics])
  const activeLyricLine = activeLyricIndex >= 0 ? lyrics[activeLyricIndex] : null
  const previousLyricLine = activeLyricIndex > 0 ? lyrics[activeLyricIndex - 1]?.text || '' : ''
  const nextLyricLine =
    activeLyricIndex >= 0 && activeLyricIndex < lyrics.length - 1 ? lyrics[activeLyricIndex + 1]?.text || '' : ''

  const refreshSkins = useCallback(async () => {
    const skins = await window.qian.skins.list()
    setAvailableSkins(skins.length > 0 ? skins : SKINS)
    return skins
  }, [])

  const refreshConversionHistory = useCallback(async () => {
    setConversionHistory(await window.qian.converter.listHistory())
  }, [])

  const refreshLayoutPresets = useCallback(async () => {
    const presets = await window.qian.window.listLayoutPresets()
    setLayoutPresets(presets)
    setSelectedLayoutPresetId((current) => (current && presets.some((preset) => preset.id === current) ? current : presets[0]?.id || ''))
    return presets
  }, [])

  useEffect(() => {
    let isMounted = true

    void window.qian.settings.load().then((state) => {
      if (!isMounted) return

      if (state) {
        setTracks(state.tracks)
        setActiveTrackId(state.activeTrackId)
        setSkin(state.skin)
        setVolume(state.volume)
        setBalance(state.balance)
        setMode(state.mode)
        setEqBands(state.eqBands.length > 0 ? state.eqBands : createDefaultEq())
        setEqEnabled(state.eqEnabled ?? true)
        setEqPresetId(state.eqPresetId ?? CUSTOM_EQ_PRESET_ID)
        setEqPreamp(state.eqPreamp ?? 0)
        setUserEqPresets(state.userEqPresets ?? [])
        setEqAnalyzerMode(state.eqAnalyzerMode ?? 'spectrum')
        setEqPeakHoldEnabled(state.eqPeakHoldEnabled ?? false)
        setLyricOffset(state.lyricOffset)
        setLyricFontScale(state.lyricFontScale ?? 1)
        setLyricDisplayPresetId(state.lyricDisplayPresetId ?? 'standard')
        setUserLyricDisplayPresets(state.userLyricDisplayPresets ?? [])
        setDesktopLyricsOpacity(state.desktopLyricsOpacity ?? 0.92)
        setDesktopLyricsLocked(state.desktopLyricsLocked ?? false)
        setShowMini(state.showMini)
        setCurrentTime(state.lastPosition)
        pendingInitialSeekRef.current = state.lastPosition || null
      }

      setHasHydratedSettings(true)
    })

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    let isMounted = true

    void window.qian.converter.getBatchSnapshot().then((snapshot) => {
      if (isMounted) {
        setConversionQueue(snapshot)
      }
    })
    void refreshConversionHistory()

    const unsubscribe = window.qian.converter.onBatchUpdate((snapshot) => {
      setConversionQueue(snapshot)
      if (snapshot.status === 'finished' || snapshot.status === 'canceled' || snapshot.status === 'failed') {
        void refreshConversionHistory()
      }
    })

    return () => {
      isMounted = false
      unsubscribe()
    }
  }, [refreshConversionHistory])

  useEffect(() => {
    void refreshSkins().then((skins) => {
      if (skins.length > 0 && !skins.some((item) => item.id === skin)) {
        setSkin(skins[0].id)
      }
    })
  }, [refreshSkins])

  useEffect(() => {
    const options = CONVERSION_ENCODER_PRESETS[conversionFormat]
    if (!options.some((option) => option.id === conversionEncoderPresetId)) {
      setConversionEncoderPresetId(DEFAULT_ENCODER_PRESET_BY_FORMAT[conversionFormat])
    }
  }, [conversionEncoderPresetId, conversionFormat])

  useEffect(() => {
    if (!isBatchConverting) {
      return
    }

    const timer = window.setInterval(() => setConversionProgressTick((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [isBatchConverting])

  useEffect(() => {
    void refreshLayoutPresets()
  }, [refreshLayoutPresets])

  useEffect(() => {
    if (!hasHydratedSettings) {
      return
    }

    const state: QianAppState = {
      schemaVersion: APP_STATE_SCHEMA_VERSION,
      tracks,
      activeTrackId: activeTrack?.id || null,
      skin,
      volume,
      balance,
      mode,
      eqBands,
      eqEnabled,
      eqPresetId,
      eqPreamp,
      eqAnalyzerMode,
      eqPeakHoldEnabled,
      userEqPresets,
      lyricOffset,
      lyricFontScale,
      lyricDisplayPresetId,
      userLyricDisplayPresets,
      desktopLyricsOpacity,
      desktopLyricsLocked,
      showMini,
      lastPosition: currentTime
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    const saveTimer = window.setTimeout(() => {
      void window.qian.settings.save(state)
    }, 500)

    return () => window.clearTimeout(saveTimer)
  }, [
    activeTrack?.id,
    balance,
    currentTime,
    desktopLyricsLocked,
    desktopLyricsOpacity,
    eqBands,
    eqEnabled,
    eqAnalyzerMode,
    eqPeakHoldEnabled,
    eqPreamp,
    eqPresetId,
    hasHydratedSettings,
    lyricDisplayPresetId,
    lyricFontScale,
    lyricOffset,
    mode,
    showMini,
    skin,
    tracks,
    userEqPresets,
    userLyricDisplayPresets,
    volume
  ])

  useEffect(() => {
    if (!activeTrack && tracks.length > 0) {
      setActiveTrackId(tracks[0].id)
    }
  }, [activeTrack, tracks])

  useEffect(() => {
    if (!activeTrack || !audioRef.current) {
      return
    }

    const audio = audioRef.current
    const playbackPath = activeTrack.playbackPath || activeTrack.path
    audio.src = window.qian.media.url(playbackPath)
    audio.load()
    setCurrentTime(0)
    setDuration(activeTrack.duration || 0)
    setLyrics([])

    void window.qian.lyrics.readNearTrack(playbackPath).then((payload) => {
      setLyrics(payload.raw ? parseLrc(payload.raw) : [])
    })

    if (isPlaying) {
      void audio.play().catch(() => setIsPlaying(false))
    }
  }, [activeTrack?.id])

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume
    }
  }, [volume])

  useEffect(() => {
    if (pannerRef.current) {
      pannerRef.current.pan.value = balance
    }
  }, [balance])

  useEffect(() => {
    filtersRef.current.forEach((filter, index) => {
      filter.gain.value = eqEnabled ? eqBands[index]?.gain ?? 0 : 0
    })
    if (preampRef.current) {
      preampRef.current.gain.value = eqEnabled ? dbToGain(eqPreamp) : 1
    }
  }, [eqBands, eqEnabled, eqPreamp])

  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current
    if (!audio || sourceRef.current) {
      return
    }

    const context = new AudioContext()
    const source = context.createMediaElementSource(audio)
    const preamp = context.createGain()
    const filters = EQ_FREQUENCIES.map((frequency, index) => {
      const filter = context.createBiquadFilter()
      filter.type = 'peaking'
      filter.frequency.value = frequency
      filter.Q.value = 1.2
      filter.gain.value = eqEnabled ? eqBands[index]?.gain ?? 0 : 0
      return filter
    })
    const panner = context.createStereoPanner()
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.72

    preamp.gain.value = eqEnabled ? dbToGain(eqPreamp) : 1
    source.connect(preamp)
    preamp.connect(filters[0])
    for (let index = 0; index < filters.length - 1; index += 1) {
      filters[index].connect(filters[index + 1])
    }
    filters[filters.length - 1].connect(panner)
    panner.connect(analyser)
    analyser.connect(context.destination)
    panner.pan.value = balance

    audioContextRef.current = context
    sourceRef.current = source
    preampRef.current = preamp
    filtersRef.current = filters
    pannerRef.current = panner
    analyserRef.current = analyser
    analyserDataRef.current = new Uint8Array(analyser.frequencyBinCount)
  }, [balance, eqBands, eqEnabled, eqPreamp])

  useEffect(() => {
    if (!isPlaying || !analyserRef.current || !analyserDataRef.current) {
      if (analyserFrameRef.current !== null) {
        window.cancelAnimationFrame(analyserFrameRef.current)
        analyserFrameRef.current = null
      }
      setEqAnalyzerLevels(Array.from({ length: ANALYZER_BAND_COUNT }, () => 0))
      setEqAnalyzerPeaks(Array.from({ length: ANALYZER_BAND_COUNT }, () => 0))
      return
    }

    const analyser = analyserRef.current
    const data = analyserDataRef.current
    const tick = () => {
      analyser.getByteFrequencyData(data)
      const binStep = Math.max(1, Math.floor(data.length / ANALYZER_BAND_COUNT))
      const nextLevels = Array.from({ length: ANALYZER_BAND_COUNT }, (_, bandIndex) => {
        const start = bandIndex * binStep
        const end = Math.min(data.length, start + binStep)
        let peak = 0
        for (let index = start; index < end; index += 1) {
          peak = Math.max(peak, data[index])
        }
        return Number((peak / 255).toFixed(3))
      })
      setEqAnalyzerLevels(nextLevels)
      setEqAnalyzerPeaks((current) =>
        eqPeakHoldEnabled
          ? nextLevels.map((level, index) => Number(Math.max(level, (current[index] ?? 0) - 0.018).toFixed(3)))
          : Array.from({ length: ANALYZER_BAND_COUNT }, () => 0)
      )
      analyserFrameRef.current = window.requestAnimationFrame(tick)
    }

    analyserFrameRef.current = window.requestAnimationFrame(tick)
    return () => {
      if (analyserFrameRef.current !== null) {
        window.cancelAnimationFrame(analyserFrameRef.current)
        analyserFrameRef.current = null
      }
    }
  }, [eqPeakHoldEnabled, isPlaying])

  const addTracks = useCallback(
    (incoming: AudioTrack[]) => {
      if (incoming.length === 0) return
      setTracks((current) => {
        const next = upsertTracks(current, incoming)
        if (!activeTrackId) {
          setActiveTrackId(next[0]?.id || null)
        }
        return next
      })
    },
    [activeTrackId]
  )

  const chooseFiles = useCallback(async () => {
    addTracks(await window.qian.library.chooseFiles())
  }, [addTracks])

  const chooseFolder = useCallback(async () => {
    addTracks(await window.qian.library.chooseFolder())
  }, [addTracks])

  const importPlaylist = useCallback(async () => {
    addTracks(await window.qian.library.importPlaylist())
  }, [addTracks])

  const exportPlaylist = useCallback(async () => {
    await window.qian.library.exportPlaylist(tracks)
  }, [tracks])

  const convertActiveTrack = useCallback(async () => {
    if (!activeTrack) {
      setConversionStatus('无曲目')
      return
    }

    setConversionStatus('转换中')
    const result = await window.qian.converter.convertTrack(activeTrack, conversionFormat, conversionEncoderPresetId)
    if (result.ok) {
      setConversionStatus('已转换')
      setIsSkinInstallerOpen(false)
      setIsConverterPanelOpen(true)
      await refreshConversionHistory()
      return
    }

    setConversionStatus(result.error ? '转换失败' : '')
  }, [activeTrack, conversionEncoderPresetId, conversionFormat, refreshConversionHistory])

  const convertBatchTracks = useCallback(async () => {
    if (isBatchConverting) {
      setConversionQueue(await window.qian.converter.cancelBatch())
      return
    }

    if (tracks.length === 0) {
      setConversionStatus('无曲目')
      return
    }

    setConversionStatus('')
    setIsSkinInstallerOpen(false)
    setIsConverterPanelOpen(true)
    const snapshot = await window.qian.converter.startBatch(
      tracks,
      conversionFormat,
      conversionNamingTemplate,
      conversionEncoderPresetId
    )
    setConversionQueue(snapshot)
    if (snapshot.status === 'failed') {
      setConversionStatus('批量失败')
    }
  }, [conversionEncoderPresetId, conversionFormat, conversionNamingTemplate, isBatchConverting, tracks])

  const revealConversionTarget = useCallback(async () => {
    if (!conversionRevealPath) {
      setConversionStatus('无结果')
      return
    }

    const revealed = await window.qian.converter.revealPath(conversionRevealPath)
    if (!revealed) {
      setConversionStatus('定位失败')
    }
  }, [conversionRevealPath])

  const retryFailedConversion = useCallback(async () => {
    const source = retryableConversionItems.length > 0 ? conversionQueue : latestConversionHistory
    const retryItems =
      retryableConversionItems.length > 0
        ? retryableConversionItems
        : latestHistoryRetryableItems
    const format = source?.format
    const outputDir = source?.outputDir

    if (!format || !outputDir || retryItems.length === 0) {
      setConversionStatus('无失败项')
      return
    }

    const retryTrackIds = new Set(retryItems.map((item) => item.trackId))
    const retryTracks = tracks.filter((track) => retryTrackIds.has(track.id))
    if (retryTracks.length === 0) {
      setConversionStatus('曲目已失效')
      return
    }

    setConversionStatus('')
    setConversionHistoryExpanded(false)
    const snapshot = await window.qian.converter.retryBatch(
      retryTracks,
      format,
      outputDir,
      source?.namingTemplate || conversionNamingTemplate,
      source?.encoderPresetId || conversionEncoderPresetId
    )
    setConversionQueue(snapshot)
    if (snapshot.status === 'failed') {
      setConversionStatus('重试失败')
    }
  }, [
    conversionEncoderPresetId,
    conversionNamingTemplate,
    conversionQueue,
    latestConversionHistory,
    latestHistoryRetryableItems,
    retryableConversionItems,
    tracks
  ])

  const clearConversionHistory = useCallback(async () => {
    if (await window.qian.converter.clearHistory()) {
      setConversionHistory([])
      setConversionHistoryExpanded(false)
    }
  }, [])

  const exportConversionHistory = useCallback(async () => {
    const result = await window.qian.converter.exportHistory()
    if (!result.ok) {
      if (result.error) {
        setConversionStatus('日志导出失败')
      }
      return
    }

    setConversionStatus('日志已导出')
    if (result.outputPath) {
      await window.qian.converter.revealPath(result.outputPath)
    }
  }, [])

  const showDesktopLyrics = useCallback(async () => {
    await window.qian.desktopLyrics.show()
  }, [])

  const refreshPanelVisibility = useCallback(async () => {
    const entries = await Promise.all(
      PANEL_KINDS.map(async (kind) => [kind, await window.qian.panels.isVisible(kind)] as const)
    )
    setPanelVisibility(Object.fromEntries(entries) as Record<PanelWindowKind, boolean>)
  }, [])

  const togglePanelWindow = useCallback(async (kind: PanelWindowKind) => {
    const isVisible = await window.qian.panels.toggle(kind)
    setPanelVisibility((current) => ({ ...current, [kind]: isVisible }))
  }, [])

  const cycleSkin = useCallback(() => {
    setSkin((current) => {
      const skins = availableSkins.length > 0 ? availableSkins : SKINS
      const index = skins.findIndex((item) => item.id === current)
      return skins[(index + 1) % skins.length].id
    })
  }, [availableSkins])

  const importSkinManifest = useCallback(async () => {
    const result = await window.qian.skins.importManifest()
    if (!result.ok || !result.skin) {
      if (result.error) {
        setSkinImportResult(result)
      }
      return
    }

    await refreshSkins()
    setSkin(result.skin.id)
    setSkinImportResult(result)
  }, [refreshSkins])

  const removeCurrentSkin = useCallback(async () => {
    if (!skin.startsWith('user-')) {
      return
    }

    const removed = await window.qian.skins.remove(skin)
    if (!removed) {
      setSkinImportResult({ ok: false, error: 'Built-in skins cannot be removed' })
      return
    }

    const removedSkin = availableSkins.find((item) => item.id === skin)
    const skins = await refreshSkins()
    setSkin(skins[0]?.id || 'myth-purple')
    setSkinImportResult({ ok: true, summary: `Removed ${removedSkin?.name || skin}` })
  }, [availableSkins, refreshSkins, skin])

  const revealCurrentSkinAssets = useCallback(async () => {
    const revealed = await window.qian.skins.revealAssets(skin)
    if (!revealed) {
      setSkinImportResult({ ok: false, error: 'No installed skin assets to reveal' })
    }
  }, [skin])

  const saveCurrentLayoutPreset = useCallback(async () => {
    const fallbackName = `布局 ${layoutPresets.length + 1}`
    const name = window.prompt('保存当前四窗口布局', fallbackName)
    if (name === null) {
      return
    }

    const preset = await window.qian.window.saveLayoutPreset(name)
    if (!preset) {
      return
    }

    const presets = await refreshLayoutPresets()
    setSelectedLayoutPresetId(presets.find((item) => item.id === preset.id)?.id || preset.id)
    setLayoutPresetStatus({ type: 'ok', message: `已保存 ${preset.name}` })
  }, [layoutPresets.length, refreshLayoutPresets])

  const renameSelectedLayoutPreset = useCallback(async () => {
    if (!selectedLayoutPreset) {
      return
    }

    const name = window.prompt('重命名四窗口布局', selectedLayoutPreset.name)
    if (name === null) {
      return
    }

    const renamed = await window.qian.window.renameLayoutPreset(selectedLayoutPreset.id, name)
    if (!renamed) {
      setLayoutPresetStatus({ type: 'error', message: '重命名失败' })
      return
    }

    const presets = await refreshLayoutPresets()
    setSelectedLayoutPresetId(presets.find((item) => item.id === renamed.id)?.id || renamed.id)
    setLayoutPresetStatus({ type: 'ok', message: `已重命名 ${renamed.name}` })
  }, [refreshLayoutPresets, selectedLayoutPreset])

  const overwriteSelectedLayoutPreset = useCallback(async () => {
    if (!selectedLayoutPreset) {
      return
    }

    if (!window.confirm(`用当前四窗口位置覆盖「${selectedLayoutPreset.name}」？`)) {
      return
    }

    const overwritten = await window.qian.window.overwriteLayoutPreset(selectedLayoutPreset.id)
    if (!overwritten) {
      setLayoutPresetStatus({ type: 'error', message: '覆盖失败' })
      return
    }

    const presets = await refreshLayoutPresets()
    setSelectedLayoutPresetId(presets.find((item) => item.id === overwritten.id)?.id || overwritten.id)
    setLayoutPresetStatus({ type: 'ok', message: `已覆盖 ${overwritten.name}` })
  }, [refreshLayoutPresets, selectedLayoutPreset])

  const applySelectedLayoutPreset = useCallback(async () => {
    if (!selectedLayoutPresetId) {
      return
    }

    if (await window.qian.window.applyLayoutPreset(selectedLayoutPresetId)) {
      await refreshPanelVisibility()
      setLayoutPresetStatus({ type: 'ok', message: '已应用布局' })
    }
  }, [refreshPanelVisibility, selectedLayoutPresetId])

  const deleteSelectedLayoutPreset = useCallback(async () => {
    if (!selectedLayoutPresetId) {
      return
    }

    if (await window.qian.window.deleteLayoutPreset(selectedLayoutPresetId)) {
      await refreshLayoutPresets()
      setLayoutPresetStatus({ type: 'ok', message: '已删除布局' })
    }
  }, [refreshLayoutPresets, selectedLayoutPresetId])

  const importLayoutPresets = useCallback(async () => {
    const result = await window.qian.window.importLayoutPresets()
    if (!result.ok) {
      if (result.error) {
        setLayoutPresetStatus({ type: 'error', message: result.error })
      }
      return
    }

    const presets = await refreshLayoutPresets()
    const importedId = result.presets?.[0]?.id
    setSelectedLayoutPresetId(presets.find((preset) => preset.id === importedId)?.id || presets[0]?.id || '')
    setLayoutPresetStatus({ type: 'ok', message: result.summary || '已导入布局' })
  }, [refreshLayoutPresets])

  const exportSelectedLayoutPreset = useCallback(async () => {
    if (!selectedLayoutPresetId) {
      return
    }

    const result = await window.qian.window.exportLayoutPreset(selectedLayoutPresetId)
    if (!result.ok) {
      if (result.error) {
        setLayoutPresetStatus({ type: 'error', message: result.error })
      }
      return
    }

    setLayoutPresetStatus({ type: 'ok', message: result.summary || '已导出布局' })
  }, [selectedLayoutPresetId])

  const playTrackAt = useCallback(
    (index: number) => {
      const track = tracks[index]
      if (!track) return
      setActiveTrackId(track.id)
      setIsPlaying(true)
    },
    [tracks]
  )

  const playTrackById = useCallback(
    (trackId: string) => {
      const track = tracks.find((item) => item.id === trackId)
      if (!track) return
      setActiveTrackId(track.id)
      setIsPlaying(true)
    },
    [tracks]
  )

  const jumpToNext = useCallback(() => {
    if (tracks.length === 0) return

    if (mode === 'shuffle') {
      const nextIndex = Math.floor(Math.random() * tracks.length)
      playTrackAt(nextIndex)
      return
    }

    const nextIndex = activeIndex + 1
    if (nextIndex < tracks.length) {
      playTrackAt(nextIndex)
    } else if (mode === 'repeat-all') {
      playTrackAt(0)
    } else {
      setIsPlaying(false)
    }
  }, [activeIndex, mode, playTrackAt, tracks.length])

  const jumpToPrevious = useCallback(() => {
    if (tracks.length === 0) return

    const previousIndex = activeIndex <= 0 ? tracks.length - 1 : activeIndex - 1
    playTrackAt(previousIndex)
  }, [activeIndex, playTrackAt, tracks.length])

  const togglePlay = useCallback(async () => {
    if (!audioRef.current || !activeTrack) {
      if (tracks.length > 0) {
        playTrackAt(0)
      }
      return
    }

    ensureAudioGraph()
    if (audioContextRef.current?.state === 'suspended') {
      await audioContextRef.current.resume()
    }

    if (audioRef.current.paused) {
      await audioRef.current.play()
      setIsPlaying(true)
    } else {
      audioRef.current.pause()
      setIsPlaying(false)
    }
  }, [activeTrack, ensureAudioGraph, playTrackAt, tracks.length])

  const handleSeek = (value: number) => {
    if (!audioRef.current) return
    audioRef.current.currentTime = activeCueStart + value
    setCurrentTime(value)
  }

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const paths = Array.from(event.dataTransfer.files)
      .map((file) => (file as File & { path?: string }).path)
      .filter((path): path is string => Boolean(path))
    addTracks(await window.qian.library.inspectPaths(paths))
  }

  const clearPlaylist = useCallback(() => {
    setTracks([])
    setActiveTrackId(null)
    setIsPlaying(false)
    setLyrics([])
    setCurrentTime(0)
  }, [])

  const removeTracks = useCallback(
    (trackIds: string[]) => {
      const removeSet = new Set(trackIds)
      if (removeSet.size === 0) return

      setTracks((current) => {
        const activeWasRemoved = activeTrackId ? removeSet.has(activeTrackId) : false
        const activeTrackIndexBeforeRemove = current.findIndex((track) => track.id === activeTrackId)
        const next = current.filter((track) => !removeSet.has(track.id))

        if (activeWasRemoved) {
          const replacement = next[Math.min(activeTrackIndexBeforeRemove, next.length - 1)] || null
          setActiveTrackId(replacement?.id || null)
          if (!replacement) {
            setIsPlaying(false)
            setLyrics([])
            setCurrentTime(0)
          }
        }

        return next
      })
    },
    [activeTrackId]
  )

  const moveTrack = useCallback((trackId: string, targetTrackId: string, insertAfter: boolean) => {
    setTracks((current) => moveTrackToTarget(current, trackId, targetTrackId, insertAfter))
  }, [])

  const moveTracks = useCallback((trackIds: string[], direction: 'up' | 'down' | 'top' | 'bottom') => {
    setTracks((current) => moveTracksByDirection(current, trackIds, direction))
  }, [])

  const resetEqualizer = useCallback(() => {
    setEqBands(createEqFromPreset('flat'))
    setEqPresetId('flat')
    setEqPreamp(0)
    setEqEnabled(true)
  }, [])

  const applyEqualizerPreset = useCallback(
    (presetId: EqualizerPresetId) => {
      if (presetId === CUSTOM_EQ_PRESET_ID) {
        setEqPresetId(CUSTOM_EQ_PRESET_ID)
        return
      }

      const userPreset = userEqPresets.find((preset) => preset.id === presetId)
      if (userPreset) {
        setEqBands(EQ_FREQUENCIES.map((frequency, index) => ({ frequency, gain: userPreset.gains[index] ?? 0 })))
        setEqPreamp(userPreset.preamp ?? 0)
        setEqEnabled(userPreset.enabled ?? true)
        setEqPresetId(userPreset.id)
        return
      }

      setEqBands(createEqFromPreset(presetId))
      setEqPreamp(0)
      setEqPresetId(presetId)
      setEqEnabled(true)
    },
    [userEqPresets]
  )

  const saveEqualizerPreset = useCallback(
    (name?: string) => {
      const id = createUserPresetId()
      const nextPreset: EqualizerPreset = {
        id,
        name: normalizePresetName(name || '', `自定EQ ${userEqPresets.length + 1}`),
        gains: EQ_FREQUENCIES.map((_, index) => eqBands[index]?.gain ?? 0),
        preamp: eqPreamp,
        enabled: eqEnabled,
        isUser: true
      }
      setUserEqPresets((current) => [...current, nextPreset])
      setEqPresetId(id)
    },
    [eqBands, eqEnabled, eqPreamp, userEqPresets.length]
  )

  const deleteEqualizerPreset = useCallback(
    (presetId: string) => {
      setUserEqPresets((current) => current.filter((preset) => preset.id !== presetId))
      if (eqPresetId === presetId) {
        setEqPresetId(CUSTOM_EQ_PRESET_ID)
      }
    },
    [eqPresetId]
  )

  const renameEqualizerPreset = useCallback((presetId: string, name?: string) => {
    const nextName = normalizePresetName(name || '', '')
    if (!presetId.startsWith('user-') || !nextName) {
      return
    }

    setUserEqPresets((current) =>
      current.map((preset) => (preset.id === presetId ? { ...preset, name: nextName } : preset))
    )
  }, [])

  const applyLyricDisplayPreset = useCallback(
    (presetId: LyricDisplayPresetId) => {
      const preset =
        LYRIC_DISPLAY_PRESETS.find((item) => item.id === presetId) ||
        userLyricDisplayPresets.find((item) => item.id === presetId)
      if (!preset) return

      setLyricFontScale(clamp(preset.lyricFontScale, MIN_LYRIC_FONT_SCALE, MAX_LYRIC_FONT_SCALE))
      setDesktopLyricsOpacity(clamp(preset.desktopLyricsOpacity, 0.45, 1))
      setDesktopLyricsLocked(preset.desktopLyricsLocked)
      setLyricDisplayPresetId(preset.id)
    },
    [userLyricDisplayPresets]
  )

  const saveLyricDisplayPreset = useCallback(
    (name?: string) => {
      const id = createUserPresetId()
      const nextPreset: LyricDisplayPreset = {
        id,
        name: normalizePresetName(name || '', `显示 ${userLyricDisplayPresets.length + 1}`),
        lyricFontScale,
        desktopLyricsOpacity,
        desktopLyricsLocked,
        isUser: true
      }
      setUserLyricDisplayPresets((current) => [...current, nextPreset])
      setLyricDisplayPresetId(id)
    },
    [desktopLyricsLocked, desktopLyricsOpacity, lyricFontScale, userLyricDisplayPresets.length]
  )

  const deleteLyricDisplayPreset = useCallback(
    (presetId: string) => {
      setUserLyricDisplayPresets((current) => current.filter((preset) => preset.id !== presetId))
      if (lyricDisplayPresetId === presetId) {
        setLyricDisplayPresetId('standard')
      }
    },
    [lyricDisplayPresetId]
  )

  const renameLyricDisplayPreset = useCallback((presetId: string, name?: string) => {
    const nextName = normalizePresetName(name || '', '')
    if (!presetId.startsWith('user-') || !nextName) {
      return
    }

    setUserLyricDisplayPresets((current) =>
      current.map((preset) => (preset.id === presetId ? { ...preset, name: nextName } : preset))
    )
  }, [])

  useEffect(() => {
    const line = activeLyricLine?.text || activeTrack?.title || 'Qian Neo'
    void window.qian.desktopLyrics.update({
      skin,
      title: activeTrack?.title || 'Qian Neo',
      artist: activeTrack?.artist || '',
      line,
      previousLine: previousLyricLine,
      nextLine: nextLyricLine,
      isPlaying,
      opacity: desktopLyricsOpacity,
      locked: desktopLyricsLocked
    })
  }, [
    activeLyricLine?.text,
    activeTrack?.artist,
    activeTrack?.title,
    desktopLyricsLocked,
    desktopLyricsOpacity,
    isPlaying,
    nextLyricLine,
    previousLyricLine,
    skin
  ])

  useEffect(() => {
    void window.qian.panels.update({
      skin,
      tracks,
      activeTrackId: activeTrack?.id || null,
      activeLyricIndex,
      lyrics,
      eqBands,
      eqAnalyzerLevels,
      eqAnalyzerPeaks,
      eqAnalyzerMode,
      eqPeakHoldEnabled,
      eqEnabled,
      eqPresetId,
      eqPreamp,
      userEqPresets,
      lyricOffset,
      lyricFontScale,
      lyricDisplayPresetId,
      userLyricDisplayPresets,
      desktopLyricsOpacity,
      desktopLyricsLocked,
      isPlaying,
      currentTime,
      duration: displayedDuration,
      title: activeTrack?.title || 'Qian Neo',
      artist: activeTrack?.artist || ''
    })
  }, [
    activeLyricIndex,
    activeTrack?.artist,
    activeTrack?.id,
    activeTrack?.title,
    currentTime,
    displayedDuration,
    eqAnalyzerLevels,
    eqAnalyzerPeaks,
    eqAnalyzerMode,
    eqPeakHoldEnabled,
    eqBands,
    eqEnabled,
    eqPreamp,
    eqPresetId,
    isPlaying,
    desktopLyricsLocked,
    desktopLyricsOpacity,
    lyricDisplayPresetId,
    lyricFontScale,
    lyricOffset,
    lyrics,
    skin,
    tracks,
    userEqPresets,
    userLyricDisplayPresets
  ])

  useEffect(() => {
    void refreshPanelVisibility()
    const timer = window.setInterval(() => {
      void refreshPanelVisibility()
    }, 1000)

    return () => window.clearInterval(timer)
  }, [refreshPanelVisibility])

  useEffect(() => {
    const handleCommand = (message: PlayerCommandMessage) => {
      const { command, trackId } = message
      switch (command) {
        case 'open-files':
          void chooseFiles()
          break
        case 'open-folder':
          void chooseFolder()
          break
        case 'import-playlist':
          void importPlaylist()
          break
        case 'export-playlist':
          void exportPlaylist()
          break
        case 'toggle-play':
          void togglePlay()
          break
        case 'previous':
          jumpToPrevious()
          break
        case 'next':
          jumpToNext()
          break
        case 'toggle-mini':
          setShowMini((value) => !value)
          break
        case 'show-desktop-lyrics':
          void showDesktopLyrics()
          break
        case 'show-playlist-window':
          void togglePanelWindow('playlist')
          break
        case 'show-lyrics-window':
          void togglePanelWindow('lyrics')
          break
        case 'show-equalizer-window':
          void togglePanelWindow('equalizer')
          break
        case 'reset-layout':
          void window.qian.window.resetClassicLayout()
          break
        case 'cycle-skin':
          cycleSkin()
          break
        case 'play-track':
          if (trackId) playTrackById(trackId)
          break
        case 'clear-playlist':
          clearPlaylist()
          break
        case 'remove-track':
          if (trackId) removeTracks([trackId])
          break
        case 'remove-tracks':
          if (message.trackIds) removeTracks(message.trackIds)
          break
        case 'move-track':
          if (trackId && message.targetTrackId) {
            moveTrack(trackId, message.targetTrackId, Boolean(message.insertAfter))
          }
          break
        case 'move-tracks':
          if (message.trackIds && message.direction) {
            moveTracks(message.trackIds, message.direction)
          }
          break
        case 'reset-eq':
          resetEqualizer()
          break
        case 'set-eq-band':
          if (typeof message.bandIndex === 'number' && typeof message.gain === 'number') {
            setEqBands((current) =>
              current.map((band, index) => (index === message.bandIndex ? { ...band, gain: message.gain || 0 } : band))
            )
            setEqPresetId(CUSTOM_EQ_PRESET_ID)
            setEqEnabled(true)
          }
          break
        case 'set-eq-enabled':
          if (typeof message.enabled === 'boolean') {
            setEqEnabled(message.enabled)
          }
          break
        case 'set-eq-preamp':
          if (typeof message.preamp === 'number') {
            setEqPreamp(clamp(message.preamp, -12, 12))
            setEqPresetId(CUSTOM_EQ_PRESET_ID)
          }
          break
        case 'set-eq-analyzer-mode':
          if (message.eqAnalyzerMode) {
            setEqAnalyzerMode(message.eqAnalyzerMode)
          }
          break
        case 'set-eq-peak-hold-enabled':
          if (typeof message.eqPeakHoldEnabled === 'boolean') {
            setEqPeakHoldEnabled(message.eqPeakHoldEnabled)
          }
          break
        case 'apply-eq-preset':
          if (message.eqPresetId) {
            applyEqualizerPreset(message.eqPresetId)
          }
          break
        case 'save-eq-preset':
          saveEqualizerPreset(message.presetName)
          break
        case 'rename-eq-preset':
          if (message.presetId) {
            renameEqualizerPreset(message.presetId, message.presetName)
          }
          break
        case 'delete-eq-preset':
          if (message.presetId) {
            deleteEqualizerPreset(message.presetId)
          }
          break
        case 'set-lyric-offset':
          if (typeof message.lyricOffset === 'number') {
            setLyricOffset(clamp(message.lyricOffset, -10, 10))
            setLyricDisplayPresetId('standard')
          }
          break
        case 'adjust-lyric-offset':
          if (typeof message.lyricDelta === 'number') {
            setLyricOffset((value) => clamp(Number((value + message.lyricDelta!).toFixed(1)), -10, 10))
          }
          break
        case 'set-lyric-font-scale':
          if (typeof message.lyricFontScale === 'number') {
            setLyricFontScale(clamp(message.lyricFontScale, MIN_LYRIC_FONT_SCALE, MAX_LYRIC_FONT_SCALE))
            setLyricDisplayPresetId('standard')
          }
          break
        case 'set-desktop-lyrics-opacity':
          if (typeof message.desktopLyricsOpacity === 'number') {
            setDesktopLyricsOpacity(clamp(message.desktopLyricsOpacity, 0.45, 1))
            setLyricDisplayPresetId('standard')
          }
          break
        case 'set-desktop-lyrics-locked':
          if (typeof message.desktopLyricsLocked === 'boolean') {
            setDesktopLyricsLocked(message.desktopLyricsLocked)
            setLyricDisplayPresetId('standard')
          }
          break
        case 'apply-lyric-display-preset':
          if (message.lyricDisplayPresetId) {
            applyLyricDisplayPreset(message.lyricDisplayPresetId)
          }
          break
        case 'save-lyric-display-preset':
          saveLyricDisplayPreset(message.presetName)
          break
        case 'rename-lyric-display-preset':
          if (message.presetId) {
            renameLyricDisplayPreset(message.presetId, message.presetName)
          }
          break
        case 'delete-lyric-display-preset':
          if (message.presetId) {
            deleteLyricDisplayPreset(message.presetId)
          }
          break
        case 'seek':
          if (typeof message.seekTime === 'number') {
            handleSeek(Math.max(0, message.seekTime - activeCueStart))
          }
          break
      }
    }

    return window.qian.player.onCommand(handleCommand)
  }, [
    chooseFiles,
    chooseFolder,
    clearPlaylist,
    cycleSkin,
    exportPlaylist,
    importPlaylist,
    activeCueStart,
    jumpToNext,
    jumpToPrevious,
    moveTrack,
    moveTracks,
    playTrackById,
    removeTracks,
    resetEqualizer,
    applyEqualizerPreset,
    saveEqualizerPreset,
    renameEqualizerPreset,
    deleteEqualizerPreset,
    applyLyricDisplayPreset,
    saveLyricDisplayPreset,
    renameLyricDisplayPreset,
    deleteLyricDisplayPreset,
    showDesktopLyrics,
    togglePanelWindow,
    togglePlay
  ])

  const mainDragHandlers = useClassicWindowDrag('main')

  return (
    <div
      className={`app window-shell ${getSkinClassName(skin, availableSkins)} ${showMini ? 'is-mini' : ''}`}
      style={getSkinShellStyle(skin, availableSkins)}
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
    >
      <audio
        ref={audioRef}
        onLoadedMetadata={(event) => {
          const mediaDuration = event.currentTarget.duration || 0
          setDuration(activeTrack?.duration || Math.max(mediaDuration - activeCueStart, 0))
          const pendingSeek = pendingInitialSeekRef.current
          if (pendingSeek !== null && pendingSeek > 0) {
            event.currentTarget.currentTime = activeCueStart + pendingSeek
            setCurrentTime(pendingSeek)
            pendingInitialSeekRef.current = null
          } else if (activeCueStart > 0) {
            event.currentTarget.currentTime = activeCueStart
          }
        }}
        onDurationChange={(event) => {
          const mediaDuration = event.currentTarget.duration || 0
          setDuration(activeTrack?.duration || Math.max(mediaDuration - activeCueStart, 0))
        }}
        onTimeUpdate={(event) => {
          const rawTime = event.currentTarget.currentTime
          const relativeTime = Math.max(0, rawTime - activeCueStart)
          setCurrentTime(relativeTime)

          if (activeCueEnd && rawTime >= activeCueEnd - 0.05) {
            if (mode === 'repeat-one') {
              event.currentTarget.currentTime = activeCueStart
              void event.currentTarget.play()
              return
            }
            jumpToNext()
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          if (mode === 'repeat-one' && audioRef.current) {
            audioRef.current.currentTime = activeCueStart
            void audioRef.current.play()
            return
          }
          jumpToNext()
        }}
      />

      <header className="titlebar">
        <div className="titlebar-drag" {...mainDragHandlers}>
          <Disc3 className="app-logo" size={18} />
          <span className="app-title">Qian Neo</span>
          <span className="app-subtitle">TTPlayer 5.x Local</span>
        </div>
        <div className="titlebar-actions">
          <select
            className="skin-select"
            aria-label="skin"
            value={skin}
            onChange={(event) => setSkin(event.target.value as SkinId)}
          >
            {availableSkins.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            className={`icon-button ${isSkinInstallerOpen ? 'is-active' : ''}`}
            title="皮肤安装器"
            onClick={() => {
              setIsConverterPanelOpen(false)
              setIsSkinInstallerOpen((value) => !value)
            }}
          >
            <Disc3 size={14} />
          </button>
          <button
            className={`icon-button ${isAlwaysOnTop ? 'is-active' : ''}`}
            title="置顶"
            onClick={async () => setIsAlwaysOnTop(await window.qian.window.toggleAlwaysOnTop())}
          >
            <Pin size={15} />
          </button>
          <button className="icon-button" title="桌面歌词" onClick={() => void showDesktopLyrics()}>
            <Album size={15} />
          </button>
          <button
            className={`icon-button ${panelVisibility.playlist ? 'is-active' : ''}`}
            title="播放列表窗口"
            onClick={() => void togglePanelWindow('playlist')}
          >
            <ListMusic size={15} />
          </button>
          <button
            className={`icon-button ${panelVisibility.lyrics ? 'is-active' : ''}`}
            title="歌词秀窗口"
            onClick={() => void togglePanelWindow('lyrics')}
          >
            <Album size={15} />
          </button>
          <button
            className={`icon-button ${panelVisibility.equalizer ? 'is-active' : ''}`}
            title="均衡器窗口"
            onClick={() => void togglePanelWindow('equalizer')}
          >
            <SlidersHorizontal size={15} />
          </button>
          <button className="icon-button" title="迷你模式" onClick={() => setShowMini((value) => !value)}>
            {showMini ? <Maximize2 size={15} /> : <Minimize2 size={15} />}
          </button>
          <button className="icon-button" title="最小化" onClick={() => void window.qian.window.minimize()}>
            <Minus size={15} />
          </button>
          <button className="icon-button danger" title="关闭" onClick={() => void window.qian.window.close()}>
            <X size={16} />
          </button>
        </div>
      </header>

      {skinImportResult && (
        <div className={`skin-import-status ${skinImportResult.ok ? 'is-ok' : 'is-error'}`}>
          <div className="skin-import-summary">
            <strong>{skinImportResult.ok ? '皮肤' : '导入失败'}</strong>
            <span title={[skinImportResult.summary, ...(skinImportResult.warnings ?? [])].filter(Boolean).join('\n')}>
              {skinImportResult.summary || skinImportResult.error || '皮肤 manifest 已处理'}
            </span>
          </div>
          {skinImportResult.warnings && skinImportResult.warnings.length > 0 && (
            <ul>
              {skinImportResult.warnings.slice(0, 3).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
              {skinImportResult.warnings.length > 3 && <li>还有 {skinImportResult.warnings.length - 3} 条校验提示</li>}
            </ul>
          )}
          <button className="icon-button" title="关闭提示" onClick={() => setSkinImportResult(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {isSkinInstallerOpen && selectedSkinManifest && (
        <section
          className="skin-installer-panel"
          style={{ '--skin-accent': selectedSkinManifest.accent } as CSSProperties}
        >
          <div className="skin-installer-head">
            <span className="skin-installer-swatch" />
            <div className="skin-installer-title">
              <strong>{selectedSkinManifest.name}</strong>
              <span>{selectedSkinManifest.sourceName}</span>
            </div>
            <span
              className={`skin-license ${
                selectedSkinManifest.legalStatus === 'licensed-assets-required' ? 'is-licensed' : ''
              }`}
            >
              {formatSkinLegalStatus(selectedSkinManifest.legalStatus)}
            </span>
          </div>
          <div className="skin-installer-list">
            {availableSkins.map((item) => (
              <button
                key={item.id}
                className={`skin-tile ${item.id === skin ? 'is-active' : ''}`}
                style={{ '--skin-accent': item.accent } as CSSProperties}
                onClick={() => setSkin(item.id)}
              >
                <span className="skin-tile-swatch" />
                <strong>{item.name}</strong>
                <small>
                  {item.isUser ? '本地' : '内置'} · {formatSkinLegalStatus(item.legalStatus)}
                </small>
              </button>
            ))}
          </div>
          <div className="skin-installer-meta">
            <span title={selectedSkinManifest.visualTarget}>{selectedSkinManifest.visualTarget}</span>
            <span>{formatSkinWindowSummary(selectedSkinManifest)}</span>
            <span>{formatSkinDensitySummary(selectedSkinManifest)}</span>
            <span>{formatSkinAssetStatus(selectedSkinManifest)}</span>
          </div>
          <div className="skin-installer-actions">
            <button className="tool-button" onClick={() => void importSkinManifest()}>
              <Plus size={13} />
              <span>安装</span>
            </button>
            <button className="tool-button" disabled={!canRevealSkinAssets(selectedSkinManifest)} onClick={() => void revealCurrentSkinAssets()}>
              <FolderOpen size={13} />
              <span>素材</span>
            </button>
            <button className="tool-button danger" disabled={!skin.startsWith('user-')} onClick={() => void removeCurrentSkin()}>
              <Trash2 size={13} />
              <span>移除</span>
            </button>
            <button className="icon-button" title="关闭皮肤安装器" onClick={() => setIsSkinInstallerOpen(false)}>
              <X size={13} />
            </button>
          </div>
        </section>
      )}

      {isConverterPanelOpen && (
        <section className="converter-panel">
          <div className="converter-panel-head">
            <div className="converter-panel-title">
              <strong>{conversionActivityLabel || '转换器'}</strong>
              <span>{conversionQueue?.outputDir || latestConversionHistory?.outputDir || 'Qian Neo Converter'}</span>
            </div>
            <div className="converter-panel-actions">
              <button className="tool-button" disabled={!activeTrack} onClick={() => void convertActiveTrack()}>
                <SlidersHorizontal size={13} />
                <span>单曲</span>
              </button>
              <button
                className={`tool-button ${isBatchConverting ? 'is-active' : ''}`}
                disabled={tracks.length === 0 || conversionQueue?.status === 'canceling'}
                onClick={() => void convertBatchTracks()}
              >
                {isBatchConverting ? <X size={13} /> : <ChevronsRight size={13} />}
                <span>{isBatchConverting ? '停止' : '批量'}</span>
              </button>
              <button className="icon-button" title="定位结果" disabled={!conversionRevealPath} onClick={() => void revealConversionTarget()}>
                <FolderOpen size={12} />
              </button>
              <button className="icon-button" title="重试失败项" disabled={!canRetryConversion} onClick={() => void retryFailedConversion()}>
                <Repeat size={12} />
              </button>
              <button
                className="icon-button danger"
                title="清空历史"
                disabled={conversionHistory.length === 0}
                onClick={() => void clearConversionHistory()}
              >
                <Trash2 size={12} />
              </button>
              <button
                className="icon-button"
                title="导出转换日志"
                disabled={conversionHistory.length === 0}
                onClick={() => void exportConversionHistory()}
              >
                <ArrowUp size={12} />
              </button>
              <button className="icon-button" title="关闭转换器" onClick={() => setIsConverterPanelOpen(false)}>
                <X size={12} />
              </button>
            </div>
          </div>

          <label className="converter-template-row">
            <span>编码</span>
            <select
              value={conversionEncoderPresetId}
              onChange={(event) => setConversionEncoderPresetId(event.target.value as ConversionEncoderPresetId)}
              title={conversionEncoderPresetOptions.map((option) => `${option.label}: ${option.detail}`).join('\n')}
            >
              {conversionEncoderPresetOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} · {option.detail}
                </option>
              ))}
            </select>
          </label>

          <label className="converter-template-row">
            <span>命名</span>
            <input
              value={conversionNamingTemplate}
              onChange={(event) => setConversionNamingTemplate(event.target.value)}
              onBlur={() =>
                setConversionNamingTemplate((value) => value.replace(/\s+/g, ' ').trim() || DEFAULT_CONVERSION_NAMING_TEMPLATE)
              }
              title="{index} {artist} {title} {album} {file} {format}"
            />
          </label>

          <div className="converter-panel-body">
            <div className="converter-section">
              <div className="converter-section-head">
                <strong>队列</strong>
                <span>
                  {conversionQueue && conversionQueue.status !== 'idle'
                    ? `${formatConversionEntryStatus(conversionQueue.status)} ${conversionQueue.completed}/${conversionQueue.total}`
                    : '空闲'}
                </span>
              </div>
              <div className="converter-progress">
                <span style={{ width: `${conversionProgressEstimate.ratio * 100}%` }} />
                <small>
                  {conversionProgressEstimate.label} · {conversionProgressEstimate.detail}
                </small>
              </div>
              <div className="converter-item-list">
                {conversionQueue && conversionQueue.items.length > 0 ? (
                  conversionQueue.items.map((item, index) => (
                    <div
                      className={`converter-item is-${item.status}`}
                      key={item.id}
                      title={[item.error, formatConversionItemDetail(item), item.outputPath, item.fileName].filter(Boolean).join('\n')}
                    >
                      <span className="converter-item-index">{String(index + 1).padStart(2, '0')}</span>
                      <span className="converter-item-title">{item.title || item.fileName}</span>
                      <span className="converter-item-status">{formatConversionItemStatus(item.status)}</span>
                      <button
                        className="icon-button"
                        title="定位此项"
                        disabled={item.status !== 'done' || !item.outputPath}
                        onClick={() => {
                          if (item.outputPath) {
                            void window.qian.converter.revealPath(item.outputPath)
                          }
                        }}
                      >
                          <FolderOpen size={11} />
                        </button>
                      <span className="converter-item-progress" style={{ width: `${Math.max(0, Math.min(1, item.progress ?? 0)) * 100}%` }} />
                      <small>{formatConversionItemDetail(item)}</small>
                    </div>
                  ))
                ) : (
                  <div className="converter-empty">无活动队列</div>
                )}
              </div>
            </div>

            <div className="converter-section">
              <div className="converter-section-head">
                <strong>历史</strong>
                <span>{conversionHistory.length > 0 ? `${conversionHistory.length} 条` : '无记录'}</span>
              </div>
              <div className="converter-history-list">
                {converterPanelHistoryRows.length === 0 ? (
                  <div className="converter-empty">无转换历史</div>
                ) : (
                  converterPanelHistoryRows.map((entry) => (
                    <div className={`converter-history-entry is-${entry.status}`} key={entry.id}>
                      <div className="converter-history-head">
                        <strong>
                          {entry.format?.toUpperCase() || '转换'} {entry.completed}/{entry.total}
                          {entry.failed > 0 ? ` 失败${entry.failed}` : ''}
                        </strong>
                        <span>
                          {formatConversionEntryStatus(entry.status)} · {formatHistoryClock(entry.finishedAt)}
                        </span>
                      </div>
                      <div className="converter-history-items">
                        {entry.items.slice(0, 4).map((item) => (
                          <div
                            className={`converter-history-item is-${item.status}`}
                            key={`${entry.id}-${item.id}`}
                            title={[item.error, item.outputPath, item.fileName].filter(Boolean).join('\n')}
                          >
                            <span>{item.title || item.fileName}</span>
                            <small>{formatConversionItemStatus(item.status)}</small>
                          </div>
                        ))}
                        {entry.items.length > 4 && <div className="converter-history-more">还有 {entry.items.length - 4} 项</div>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      <main className="main-control-surface">
        <section className="classic-main main-control-panel">
          <div className="main-lcd">
            <div className="cover-well">
              {activeTrack?.coverDataUrl ? <img src={activeTrack.coverDataUrl} alt="" /> : <Music size={30} />}
            </div>
            <div className="track-readout">
              <div className="readout-title">{activeTrack?.title || 'Qian Neo'}</div>
              <div className="readout-artist">{activeTrack?.artist || '本地音乐'}</div>
              <div className="readout-meta">
                <span>{activeTrack?.ext || 'LOCAL'}</span>
                <span>{formatTime(currentTime)}</span>
                <span>{formatTime(displayedDuration)}</span>
              </div>
            </div>
            <div className="spectrum" aria-hidden="true">
              {Array.from({ length: 18 }).map((_, index) => (
                <span key={index} style={{ animationDelay: `${index * -90}ms` }} />
              ))}
            </div>
          </div>

          <div className="progress-strip">
            <span>{formatTime(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(displayedDuration, 0)}
              step={0.1}
              value={Math.min(currentTime, displayedDuration)}
              onChange={(event) => handleSeek(Number(event.target.value))}
            />
            <span>{formatTime(displayedDuration)}</span>
          </div>

          <div className="transport">
            <button className="round-button" title="上一首" onClick={jumpToPrevious}>
              <StepBack size={20} />
            </button>
            <button className="round-button primary" title={isPlaying ? '暂停' : '播放'} onClick={() => void togglePlay()}>
              {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
            </button>
            <button className="round-button" title="下一首" onClick={jumpToNext}>
              <StepForward size={20} />
            </button>
            <button className="round-button" title="播放模式" onClick={() => setMode((value) => nextMode(value))}>
              {modeIcon(mode)}
            </button>
          </div>

          <div className="main-controls">
            <div className="main-control-group is-library">
              <button className="tool-button" title="打开文件" onClick={() => void chooseFiles()}>
                <Plus size={15} />
                <span>文件</span>
              </button>
              <button className="tool-button" title="打开目录" onClick={() => void chooseFolder()}>
                <FolderOpen size={15} />
                <span>目录</span>
              </button>
              <button className="tool-button" title="导入播放列表" onClick={() => void importPlaylist()}>
                <ListMusic size={15} />
                <span>导入</span>
              </button>
              <button className="tool-button" title="导出播放列表" onClick={() => void exportPlaylist()}>
                <Album size={15} />
                <span>导出</span>
              </button>
            </div>

            <div className="main-control-group is-converter">
              <select
                className="convert-select"
                aria-label="convert format"
                value={conversionFormat}
                onChange={(event) => {
                  const nextFormat = event.target.value as ConversionFormat
                  setConversionFormat(nextFormat)
                  setConversionEncoderPresetId(DEFAULT_ENCODER_PRESET_BY_FORMAT[nextFormat])
                }}
              >
                <option value="wav">WAV</option>
                <option value="mp3">MP3</option>
                <option value="flac">FLAC</option>
                <option value="m4a">M4A</option>
              </select>
              <button
                className="tool-button"
                title={conversionStatus || '转换当前曲目'}
                disabled={!activeTrack}
                onClick={() => void convertActiveTrack()}
              >
                <SlidersHorizontal size={15} />
                <span>{conversionStatus || '转换'}</span>
              </button>
              <button
                className={`tool-button ${isBatchConverting ? 'is-active' : ''}`}
                disabled={tracks.length === 0 || conversionQueue?.status === 'canceling'}
                title={conversionQueueTitle}
                onClick={() => void convertBatchTracks()}
              >
                {isBatchConverting ? <X size={15} /> : <ChevronsRight size={15} />}
                <span>{conversionQueueLabel}</span>
              </button>
              <button
                className={`icon-button ${isConverterPanelOpen ? 'is-active' : ''}`}
                title="转换器面板"
                onClick={() => {
                  setIsSkinInstallerOpen(false)
                  setIsConverterPanelOpen((value) => !value)
                }}
              >
                <SlidersHorizontal size={13} />
              </button>
            </div>

            <div className="main-control-group is-layout">
              <select
                className="layout-preset-select"
                aria-label="layout preset"
                value={selectedLayoutPresetId}
                onChange={(event) => setSelectedLayoutPresetId(event.target.value)}
                title="布局预设"
              >
                <option value="">布局</option>
                {layoutPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <button className="icon-button" title="导入布局预设" onClick={() => void importLayoutPresets()}>
                <ArrowDown size={13} />
              </button>
              <button
                className="icon-button"
                title="导出布局预设"
                disabled={!selectedLayoutPresetId}
                onClick={() => void exportSelectedLayoutPreset()}
              >
                <ArrowUp size={13} />
              </button>
              <button className="icon-button" title="保存当前布局" onClick={() => void saveCurrentLayoutPreset()}>
                <Plus size={13} />
              </button>
              <button
                className="icon-button"
                title="重命名布局预设"
                disabled={!selectedLayoutPresetId}
                onClick={() => void renameSelectedLayoutPreset()}
              >
                <Pencil size={13} />
              </button>
              <button
                className="icon-button"
                title="用当前窗口覆盖布局预设"
                disabled={!selectedLayoutPresetId}
                onClick={() => void overwriteSelectedLayoutPreset()}
              >
                <Repeat size={13} />
              </button>
              <button
                className="icon-button"
                title="应用布局预设"
                disabled={!selectedLayoutPresetId}
                onClick={() => void applySelectedLayoutPreset()}
              >
                <Check size={13} />
              </button>
              <button
                className="icon-button danger"
                title="删除布局预设"
                disabled={!selectedLayoutPresetId}
                onClick={() => void deleteSelectedLayoutPreset()}
              >
                <Trash2 size={13} />
              </button>
            </div>

            <div className="main-control-group is-mix">
              <label className="compact-slider">
                <AudioLines size={15} />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(event) => setVolume(Number(event.target.value))}
                />
              </label>
              <label className="compact-slider">
                <ChevronLeft size={14} />
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={balance}
                  onChange={(event) => setBalance(Number(event.target.value))}
                />
                <ChevronRight size={14} />
              </label>
            </div>
          </div>

          {selectedLayoutPreset && layoutPreviewRects.length > 0 && (
            <div
              className="layout-preview-strip"
              title={`${selectedLayoutPreset.name} · ${new Date(selectedLayoutPreset.updatedAt).toLocaleString()}${
                selectedLayoutPreset.display?.label ? ` · ${selectedLayoutPreset.display.label}` : ''
              }`}
            >
              <div className="layout-preview-canvas" aria-hidden="true">
                {layoutPreviewRects.map((rect) => (
                  <span
                    key={rect.role}
                    className={`layout-preview-window ${rect.className}`}
                    style={rect.style}
                  >
                    {rect.label}
                  </span>
                ))}
              </div>
              <div className="layout-preview-meta">
                <strong>{selectedLayoutPreset.name}</strong>
                <span>
                  {new Date(selectedLayoutPreset.updatedAt).toLocaleDateString()}{' '}
                  {formatHistoryClock(selectedLayoutPreset.updatedAt)}
                  {selectedLayoutPreset.display?.label ? ` · ${selectedLayoutPreset.display.label}` : ''}
                </span>
              </div>
            </div>
          )}

          {layoutPresetStatus && (
            <div className={`layout-preset-status is-${layoutPresetStatus.type}`}>
              <span>{layoutPresetStatus.message}</span>
              <button className="icon-button" title="关闭提示" onClick={() => setLayoutPresetStatus(null)}>
                <X size={12} />
              </button>
            </div>
          )}

          {(conversionActivityLabel || conversionHistoryExpanded) && (
            <div className={`conversion-strip ${conversionHistoryExpanded ? 'is-expanded' : ''}`}>
              <div className="conversion-strip-main">
                <span className="conversion-strip-label" title={conversionQueueTitle}>
                  {conversionActivityLabel || '无转换记录'}
                </span>
                <button
                  className="icon-button"
                  title="定位结果"
                  disabled={!conversionRevealPath}
                  onClick={() => void revealConversionTarget()}
                >
                  <FolderOpen size={13} />
                </button>
                <button
                  className="icon-button"
                  title="重试失败项"
                  disabled={!canRetryConversion}
                  onClick={() => void retryFailedConversion()}
                >
                  <Repeat size={13} />
                </button>
                <button
                  className={`icon-button ${conversionHistoryExpanded ? 'is-active' : ''}`}
                  title="转换历史"
                  onClick={() => setConversionHistoryExpanded((value) => !value)}
                >
                  <ListMusic size={13} />
                </button>
                <button
                  className="icon-button danger"
                  title="清空转换历史"
                  disabled={conversionHistory.length === 0}
                  onClick={() => void clearConversionHistory()}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              {conversionHistoryExpanded && (
                <div className="conversion-history-list">
                  {conversionHistoryRows.length === 0 ? (
                    <div className="conversion-history-empty">无转换记录</div>
                  ) : (
                    conversionHistoryRows.map((entry) => {
                      const doneItem = [...entry.items].reverse().find((item) => item.status === 'done')
                      const targetPath = doneItem?.outputPath || entry.outputDir
                      return (
                        <div className="conversion-history-row" key={entry.id}>
                          <span>
                            {entry.format?.toUpperCase() || '转换'} {entry.completed}/{entry.total}
                            {entry.failed > 0 ? ` 失败${entry.failed}` : ''}
                          </span>
                          <small>{formatHistoryClock(entry.finishedAt)}</small>
                          <button
                            className="icon-button"
                            title="定位此结果"
                            disabled={!targetPath}
                            onClick={() => {
                              if (targetPath) {
                                void window.qian.converter.revealPath(targetPath)
                              }
                            }}
                          >
                            <FolderOpen size={12} />
                          </button>
                        </div>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
