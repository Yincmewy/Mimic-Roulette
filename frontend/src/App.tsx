import { useEffect, useState } from 'react'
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

export default function App() {
  const route = useHashRoute()
  const role = useGame((s) => s.role)
  const snapshot = useGame((s) => s.snapshot)
  const shake = useGame((s) => s.fx.shake)
  const errorToast = useGame((s) => s.errorToast)
  const clearError = useGame((s) => s.clearError)
  const restoreSession = useGame((s) => s.restoreSession)
  const requestSync = useGame((s) => s.requestSync)

  // 有本地会话（token + roomId）则自动重连同一座位（协议 1.）
  useEffect(() => {
    restoreSession()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 页面从后台切回 → 发 sync_request 校准（协议 5.8）
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') requestSync()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [requestSync])

  // 结算后自动跳复盘
  useEffect(() => {
    if (snapshot?.state === 'GAME_OVER' && route !== 'result') location.hash = '#/result'
  }, [snapshot?.state, route])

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
    <div className="h-full overflow-hidden relative">
      {/* 像素酒馆背景（素材包 tavern_night）+ 暗化层 */}
      <div className="tavern-bg" />
      <div className="tavern-bg-dim" />
      {/* 页面内容 */}
      <div key={shake || 'idle'} className={`relative z-10 h-full ${shake ? 'shake-anim' : ''}`}>
        {page}
      </div>
      <FxLayer />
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
