import { useState } from 'react'
import { useGame } from '../store'
import { A, charOfSeat, CHARACTER_THEME } from '../assets'

/** 大厅：房主（screen）可调 AI 数量/开桌 + 二维码；玩家等待开局 */
export default function LobbyPage() {
  const roomId = useGame((s) => s.roomId)
  const role = useGame((s) => s.role)
  const nickname = useGame((s) => s.nickname)
  const snapshot = useGame((s) => s.snapshot)
  const hostConfig = useGame((s) => s.hostConfig)
  const hostStart = useGame((s) => s.hostStart)
  const [aiCount, setAiCount] = useState(1)

  const seats = snapshot?.seats ?? []
  const isScreen = role === 'screen'
  const joinUrl = `${location.origin}/#/join/${roomId}`
  const humanJoined = seats.filter((s) => !s.nickname.startsWith('AI')).length

  return (
    <div className="h-full flex flex-col px-6 py-5 max-w-md mx-auto">
      <div className="text-center mb-5">
        <div className="text-[11px] tracking-[0.4em]" style={{ color: 'var(--text-dim)' }}>
          房间 {roomId}
        </div>
        <h2 className="text-xl font-black mt-1">{isScreen ? '酒馆已开张' : '等待开桌'}</h2>
        <div className="text-[12px] mt-1" style={{ color: 'var(--text-dim)' }}>
          {isScreen ? '让玩家扫码入座，凑齐 4 人开桌' : `${nickname} 已入座 · 等房主开桌`}
        </div>
      </div>

      {isScreen && (
        <div className="panel px-4 py-3 mb-4 text-center">
          <div className="text-[11px] tracking-widest mb-2" style={{ color: 'var(--text-dim)' }}>
            扫码入座地址（可复制投屏）
          </div>
          <div className="bg-black/40 rounded-lg px-3 py-4 mb-2">
            <div className="text-[52px] leading-none">▦</div>
            <div className="text-[10px] mt-1" style={{ color: 'var(--text-dim)' }}>
              （QR 码占位，替换为真实二维码组件）
            </div>
          </div>
          <div className="text-[11px] break-all" style={{ color: 'var(--gold)' }}>
            {joinUrl}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 mb-5">
        {Array.from({ length: 4 }, (_, i) => {
          const s = seats.find((x) => x.seatId === i)
          return (
            <div key={i} className="panel px-3 py-3 text-center">
              <div className="relative w-[56px] h-[70px] mx-auto mb-1.5 overflow-hidden flex items-center justify-center bg-black/40">
                {s ? (
                  <img src={A.char(charOfSeat(i))} alt="" draggable={false} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-2xl" style={{ color: 'var(--text-dim)' }}>🪑</span>
                )}
              </div>
              <div className="text-[13px] font-bold truncate" style={{ color: s ? 'var(--text)' : 'var(--text-dim)' }}>
                {s ? `${i + 1}号 · ${s.nickname}` : `${i + 1}号 · 虚位以待`}
              </div>
              {s && (
                <div className="text-[10px] mt-0.5" style={{ color: 'var(--gold)' }}>
                  {CHARACTER_THEME[charOfSeat(i)]}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {isScreen ? (
        <div className="mt-auto space-y-2">
          <div className="panel px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px]">AI 拟态客数量</span>
              <div className="flex items-center gap-3">
                <button className="btn btn-ghost w-9 h-9" onClick={() => { const n = Math.max(1, aiCount - 1); setAiCount(n); hostConfig(n) }}>
                  −
                </button>
                <span className="text-lg font-bold tabular-nums w-6 text-center">{aiCount}</span>
                <button className="btn btn-ghost w-9 h-9" onClick={() => { const n = Math.min(2, aiCount + 1); setAiCount(n); hostConfig(n) }}>
                  +
                </button>
              </div>
            </div>
            <div className="text-[11px] mt-2" style={{ color: 'var(--text-dim)' }}>
              已入座真人 {humanJoined} 人 · 开局时不足 4 人将由 AI 补位
            </div>
          </div>
          <button className="btn btn-primary w-full py-3.5 text-base" onClick={hostStart}>
            🎲 开桌 · 第一轮
          </button>
          <button className="btn btn-ghost w-full py-2.5 text-sm" onClick={() => (location.hash = '#/screen')}>
            👁️ 切换上帝观战视角
          </button>
        </div>
      ) : (
        <div className="mt-auto">
          <div className="panel px-4 py-3 text-center text-[13px]" style={{ color: 'var(--text-dim)' }}>
            🍸 等待房主宣布"明牌配比，暗序转盘"…
          </div>
        </div>
      )}
    </div>
  )
}
