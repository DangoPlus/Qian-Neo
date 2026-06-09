import {
  Album,
  AudioLines,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Disc3,
  FolderOpen,
  ListMusic,
  Maximize2,
  Minimize2,
  Minus,
  Music,
  Pause,
  Pin,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SlidersHorizontal,
  StepBack,
  StepForward,
  Trash2,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AudioTrack,
  ConversionFormat,
  DesktopLyricPayload,
  EqualizerBand,
  LyricLine,
  PanelWindowKind,
  PanelWindowSnapshot,
  PlaybackMode,
  PlayerCommandMessage,
  QianAppState,
  SkinId
} from '../../shared/types'
import { SKINS } from './skins'

const STORAGE_KEY = 'qian-neo-state-v1'
const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
const PANEL_KINDS: PanelWindowKind[] = ['playlist', 'lyrics', 'equalizer']

function createDefaultEq(): EqualizerBand[] {
  return EQ_FREQUENCIES.map((frequency) => ({ frequency, gain: 0 }))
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
    tracks: [],
    activeTrackId: null,
    skin: 'myth-purple',
    volume: 0.8,
    balance: 0,
    mode: 'repeat-all',
    eqBands: createDefaultEq(),
    lyricOffset: 0,
    showMini: false,
    lastPosition: 0
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    return { ...fallback, ...JSON.parse(raw) }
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

const DESKTOP_LYRIC_FALLBACK: DesktopLyricPayload = {
  skin: 'myth-purple',
  title: 'Qian Neo',
  artist: '',
  line: 'Qian Neo',
  previousLine: '',
  nextLine: '',
  isPlaying: false
}

const PANEL_SNAPSHOT_FALLBACK: PanelWindowSnapshot = {
  skin: 'myth-purple',
  tracks: [],
  activeTrackId: null,
  activeLyricIndex: -1,
  lyrics: [],
  eqBands: createDefaultEq(),
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  title: 'Qian Neo',
  artist: ''
}

function DesktopLyricsWindow(): JSX.Element {
  const [payload, setPayload] = useState<DesktopLyricPayload>(DESKTOP_LYRIC_FALLBACK)

  useEffect(() => {
    return window.qian.desktopLyrics.onUpdate(setPayload)
  }, [])

  return (
    <div className={`desktop-lyrics-window window-shell skin-${payload.skin}`}>
      <div className="desktop-lyrics-drag">
        <div className="desktop-lyrics-meta">
          <span>{payload.title}</span>
          <small>{payload.artist || (payload.isPlaying ? '正在播放' : 'Qian Neo')}</small>
        </div>
        <button className="desktop-close" title="隐藏桌面歌词" onClick={() => void window.qian.desktopLyrics.hide()}>
          <X size={16} />
        </button>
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

function PanelShell({ kind, children }: { kind: PanelWindowKind; children: JSX.Element }): JSX.Element {
  const titles: Record<PanelWindowKind, string> = {
    playlist: '播放列表',
    lyrics: '歌词秀',
    equalizer: '均衡器'
  }

  return (
    <div className={`panel-window panel-shell panel-window-${kind}`}>
      <div className="panel-window-titlebar">
        <div className="panel-window-titlebar-drag">
          <Disc3 size={15} />
          <span>{titles[kind]}</span>
        </div>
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
      {children}
    </div>
  )
}

function SyncedPanelWindow({ kind }: { kind: PanelWindowKind }): JSX.Element {
  const [snapshot, setSnapshot] = useState<PanelWindowSnapshot>(PANEL_SNAPSHOT_FALLBACK)

  useEffect(() => {
    return window.qian.panels.onUpdate(setSnapshot)
  }, [])

  const activeTrackIndex = useMemo(
    () => snapshot.tracks.findIndex((track) => track.id === snapshot.activeTrackId),
    [snapshot.tracks, snapshot.activeTrackId]
  )

  if (kind === 'playlist') {
    return (
      <div className={`app window-shell skin-${snapshot.skin}`}>
        <PanelShell kind="playlist">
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
              <button className="icon-button" title="清空" onClick={() => void window.qian.player.sendCommand({ command: 'clear-playlist' })}>
                <Trash2 size={15} />
              </button>
            </div>
            <div className="floating-track-list">
              {snapshot.tracks.length === 0 ? (
                <div className="empty-state">暂无曲目</div>
              ) : (
                snapshot.tracks.map((track, index) => (
                  <button
                    key={track.id}
                    className={`track-row ${
                      track.id === snapshot.activeTrackId ? 'is-active' : ''
                    } ${index === activeTrackIndex - 1 ? 'is-prev' : ''} ${index === activeTrackIndex + 1 ? 'is-next' : ''}`}
                    onClick={() => void window.qian.player.sendCommand({ command: 'play-track', trackId: track.id })}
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
            </div>
          </div>
        </PanelShell>
      </div>
    )
  }

  if (kind === 'lyrics') {
  return (
      <div className={`app window-shell skin-${snapshot.skin}`}>
        <PanelShell kind="lyrics">
          <div className="floating-lyrics">
            <div className="floating-now-playing">
              <strong>{snapshot.title}</strong>
              <span>{snapshot.artist || '本地音乐'}</span>
            </div>
            <div className="lyrics-stage">
              {snapshot.lyrics.length === 0 ? (
                <div className="empty-state">{snapshot.title}</div>
              ) : (
                snapshot.lyrics.map((line, index) => (
                  <button
                    key={`${line.time}-${index}`}
                    className={`lyric-line ${index === snapshot.activeLyricIndex ? 'is-active' : ''} ${
                      index === snapshot.activeLyricIndex - 1 ? 'is-prev' : ''
                    } ${index === snapshot.activeLyricIndex + 1 ? 'is-next' : ''}`}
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
      <div className={`app window-shell skin-${snapshot.skin}`}>
      <PanelShell kind="equalizer">
          <div className="floating-eq">
            <div className="panel-window-toolbar">
              <button className="tool-button" onClick={() => void window.qian.player.sendCommand({ command: 'reset-eq' })}>
                <SlidersHorizontal size={15} />
                <span>重置</span>
              </button>
            <button className="tool-button" onClick={() => void window.qian.player.sendCommand({ command: 'toggle-play' })}>
              {snapshot.isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
              <span>{snapshot.isPlaying ? '暂停' : '播放'}</span>
            </button>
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
  const [volume, setVolume] = useState(initialState.volume)
  const [balance, setBalance] = useState(initialState.balance)
  const [mode, setMode] = useState<PlaybackMode>(initialState.mode)
  const [eqBands, setEqBands] = useState<EqualizerBand[]>(initialState.eqBands)
  const [currentTime, setCurrentTime] = useState(initialState.lastPosition)
  const [duration, setDuration] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [lyrics, setLyrics] = useState<LyricLine[]>([])
  const [lyricOffset, setLyricOffset] = useState(initialState.lyricOffset)
  const [conversionFormat, setConversionFormat] = useState<ConversionFormat>('wav')
  const [conversionStatus, setConversionStatus] = useState('')
  const [isAlwaysOnTop, setIsAlwaysOnTop] = useState(false)
  const [showMini, setShowMini] = useState(initialState.showMini)
  const [panelVisibility, setPanelVisibility] = useState<Record<PanelWindowKind, boolean>>(createDefaultPanelVisibility)
  const [hasHydratedSettings, setHasHydratedSettings] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const filtersRef = useRef<BiquadFilterNode[]>([])
  const pannerRef = useRef<StereoPannerNode | null>(null)
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null)
  const pendingInitialSeekRef = useRef<number | null>(initialState.lastPosition || null)

  const activeTrack = tracks.find((track) => track.id === activeTrackId) || tracks[0] || null
  const activeIndex = activeTrack ? tracks.findIndex((track) => track.id === activeTrack.id) : -1
  const activeCueStart = activeTrack?.cueStart ?? 0
  const activeCueEnd = activeTrack?.cueEnd
  const displayedDuration =
    activeTrack?.duration && activeTrack.duration > 0 ? activeTrack.duration : Math.max(duration - activeCueStart, 0)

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
        setLyricOffset(state.lyricOffset)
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
    if (!hasHydratedSettings) {
      return
    }

    const state: QianAppState = {
      tracks,
      activeTrackId: activeTrack?.id || null,
      skin,
      volume,
      balance,
      mode,
      eqBands,
      lyricOffset,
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
    eqBands,
    hasHydratedSettings,
    lyricOffset,
    mode,
    showMini,
    skin,
    tracks,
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
      filter.gain.value = eqBands[index]?.gain ?? 0
    })
  }, [eqBands])

  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current
    if (!audio || sourceRef.current) {
      return
    }

    const context = new AudioContext()
    const source = context.createMediaElementSource(audio)
    const filters = EQ_FREQUENCIES.map((frequency, index) => {
      const filter = context.createBiquadFilter()
      filter.type = 'peaking'
      filter.frequency.value = frequency
      filter.Q.value = 1.2
      filter.gain.value = eqBands[index]?.gain ?? 0
      return filter
    })
    const panner = context.createStereoPanner()

    source.connect(filters[0])
    for (let index = 0; index < filters.length - 1; index += 1) {
      filters[index].connect(filters[index + 1])
    }
    filters[filters.length - 1].connect(panner)
    panner.connect(context.destination)
    panner.pan.value = balance

    audioContextRef.current = context
    sourceRef.current = source
    filtersRef.current = filters
    pannerRef.current = panner
  }, [balance, eqBands])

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
    const result = await window.qian.converter.convertTrack(activeTrack, conversionFormat)
    if (result.ok) {
      setConversionStatus('已转换')
      return
    }

    setConversionStatus(result.error ? '转换失败' : '')
  }, [activeTrack, conversionFormat])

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
      const index = SKINS.findIndex((item) => item.id === current)
      return SKINS[(index + 1) % SKINS.length].id
    })
  }, [])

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

  const removeTrack = useCallback(
    (trackId: string) => {
    setTracks((current) => current.filter((track) => track.id !== trackId))
    if (activeTrackId === trackId) {
      setActiveTrackId(null)
      setIsPlaying(false)
    }
    },
    [activeTrackId]
  )

  const resetEqualizer = useCallback(() => {
    setEqBands(createDefaultEq())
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
      isPlaying
    })
  }, [activeLyricLine?.text, activeTrack?.artist, activeTrack?.title, isPlaying, nextLyricLine, previousLyricLine, skin])

  useEffect(() => {
    void window.qian.panels.update({
      skin,
      tracks,
      activeTrackId: activeTrack?.id || null,
      activeLyricIndex,
      lyrics,
      eqBands,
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
    eqBands,
    isPlaying,
    lyrics,
    skin,
    tracks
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
          if (trackId) removeTrack(trackId)
          break
        case 'reset-eq':
          resetEqualizer()
          break
        case 'set-eq-band':
          if (typeof message.bandIndex === 'number' && typeof message.gain === 'number') {
            setEqBands((current) =>
              current.map((band, index) => (index === message.bandIndex ? { ...band, gain: message.gain || 0 } : band))
            )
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
    playTrackById,
    removeTrack,
    resetEqualizer,
    showDesktopLyrics,
    togglePanelWindow,
    togglePlay
  ])

  return (
    <div
      className={`app window-shell skin-${skin} ${showMini ? 'is-mini' : ''}`}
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
        <div className="titlebar-drag">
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
            {SKINS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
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
            <button className="tool-button" onClick={() => void chooseFiles()}>
              <Plus size={15} />
              <span>文件</span>
            </button>
            <button className="tool-button" onClick={() => void chooseFolder()}>
              <FolderOpen size={15} />
              <span>目录</span>
            </button>
            <button className="tool-button" onClick={() => void importPlaylist()}>
              <ListMusic size={15} />
              <span>导入</span>
            </button>
            <button className="tool-button" onClick={() => void exportPlaylist()}>
              <Album size={15} />
              <span>导出</span>
            </button>
            <select
              className="convert-select"
              aria-label="convert format"
              value={conversionFormat}
              onChange={(event) => setConversionFormat(event.target.value as ConversionFormat)}
            >
              <option value="wav">WAV</option>
              <option value="mp3">MP3</option>
              <option value="flac">FLAC</option>
              <option value="m4a">M4A</option>
            </select>
            <button className="tool-button" disabled={!activeTrack} onClick={() => void convertActiveTrack()}>
              <SlidersHorizontal size={15} />
              <span>{conversionStatus || '转换'}</span>
            </button>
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
        </section>
      </main>
    </div>
  )
}
