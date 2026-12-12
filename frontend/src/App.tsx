import { useEffect, useState, useSyncExternalStore } from 'react'
import { getAudioState, subscribeAudio, toggleMute, unlockAudio } from './audio'
import { useGame } from './store'
import JoinPage from './pages/JoinPage'
import LobbyPage from './pages/LobbyPage'
import TablePage from './pages/TablePage'
import ScreenPage from './pages/ScreenPage'
import ResultPage from './pages/ResultPage'
import FxLayer from './components/FxLayer'

function useHashRoute(): string {
  const [h, setH] = useState(() => {
    // 后端 joinUrl 为 {join-base-url}/{roomId}（如 http://host/join/8848，路径式）：
    // 启动时归一化到 hash 路由并预填房间号
    const m = location.pathname.match(/^\/join(?:\/(\d+))?\/?$/)
    if (m && location.pathname !== '/') {
      const id = m[1] ?? ''
      history.replaceState(null, '', '/')
      const target = `#/join${id ? '/' + id : ''}`
      location.hash = target
      return `join${id ? '/' + id : ''}`
    }
    return location.hash
  })
  useEffect(() => {
    const f = () => setH(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return h.replace(/^#\//, '') || 'join'
}

function ScreenAudioButton() {
  const { unlocked, muted } = useSyncExternalStore(subscribeAudio, getAudioState)

  useEffect(() => {
    if (unlocked) return
    const onClick = (event: MouseEvent) => {
      if (event.isTrusted) void unlockAudio()
    }
    window.addEventListener('click', onClick)
    return () => window.removeEventListener('click', onClick)
  }, [unlocked])

  const action = !unlocked ? '点击开启大屏语音与 BGM' : muted ? '恢复大屏音效' : '静音大屏音效'
  return (
    <button
      type="button"
      title={action}
      aria-label={action}
      className={`relative z-10 mr-3 mt-2 shrink-0 self-end rounded-full border px-3 py-1 text-xs focus-visible:outline-2 ${
        unlocked ? 'border-white/20 bg-black/50 text-white/80' : 'border-amber-300 bg-amber-200 font-semibold text-black'
      }`}
      onClick={(event) => {
        event.stopPropagation()
        if (unlocked) toggleMute()
        else void unlockAudio()
      }}
    >
      {!unlocked ? '🔇 点击开启大屏语音与 BGM' : muted ? '🔇 音效已静音' : '🔊 音效已开启'}
    </button>
  )
}

export default function App() {
  const route = useHashRoute()
  const role = useGame((s) => s.role)
  const snapshot = useGame((s) => s.snapshot)
  const gameOver = useGame((s) => s.gameOver)
  const reconnecting = useGame((s) => s.reconnecting)
  const shake = useGame((s) => s.fx.shake)
  const errorToast = useGame((s) => s.errorToast)
  const clearError = useGame((s) => s.clearError)
  const restoreSession = useGame((s) => s.restoreSession)
  const requestSync = useGame((s) => s.requestSync)

  // 有本地会话（token + roomId）则自动重连同一座位（协议 1.）
  useEffect(() => {
    if (!route.startsWith('join/')) restoreSession()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 页面从后台切回 → 发 sync_request 校准（协议 5.8）
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') requestSync()
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', requestSync)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('online', requestSync)
    }
  }, [requestSync])

  // 结算后自动跳复盘
  useEffect(() => {
    if (gameOver && route !== 'result') location.hash = '#/result'
    else if (role === 'screen' && route === 'lobby' && snapshot && snapshot.state !== 'LOBBY') {
      location.hash = '#/screen'
    }
  }, [gameOver, snapshot?.state, role, route])

  // 错误 toast 自动消失
  useEffect(() => {
    if (!errorToast) return
    const t = window.setTimeout(clearError, 2600)
    return () => clearTimeout(t)
  }, [errorToast, clearError])

  let page: React.ReactNode
  const seg = route.split('/')
  switch (seg[0]) {
    case 'lobby':
      page = role === 'screen' || snapshot?.state === 'LOBBY' ? <LobbyPage /> : <TablePage />
      break
    case 'table':
      page = <TablePage />
      break
    case 'screen':
      page = <ScreenPage />
      break
    case 'result':
      page = <ResultPage />
      break
    default:
      page = <JoinPage presetRoomId={seg[0] === 'join' ? seg[1] : undefined} />
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* 像素酒馆背景（素材包 tavern_night）+ 暗化层 */}
      <div className="tavern-bg" />
      <div className="tavern-bg-dim" />
      {role === 'screen' && ['lobby', 'screen', 'result'].includes(seg[0]) && <ScreenAudioButton />}
      {/* 页面内容 */}
      <div inert={reconnecting && route !== 'result' && seg[0] !== 'join'} key={shake || 'idle'} className={`relative z-10 min-h-0 flex-1 ${shake ? 'shake-anim' : ''}`}>
        {page}
      </div>
      <FxLayer key={role ?? 'join'} />
      {reconnecting && !gameOver && seg[0] !== 'join' && (
        <div role="status" className="absolute left-1/2 top-12 -translate-x-1/2 z-[98] panel px-4 py-2 text-sm">
          正在连接并同步牌局…
        </div>
      )}
      {errorToast && (
        <div
          className="absolute left-1/2 top-16 -translate-x-1/2 z-[98] panel px-4 py-2.5 text-[13px] font-semibold"
          style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
        >
          ⚠️ {errorToast}
        </div>
      )}
    </div>
  )
}
