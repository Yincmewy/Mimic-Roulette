import { useGame } from '../store'
import Bartender from '../components/Bartender'
import DrinkRoulette from '../components/DrinkRoulette'
import SeatCard from '../components/SeatCard'
import ChatPanel from '../components/ChatPanel'
import TurnTimer from '../components/TurnTimer'
import { AuditVotePanel, AuditHistoryPanel } from '../components/AuditPanel'

/** 大屏上帝观战视角（仅 screenKey 持有者可进）：毒酒透视 + 阵营标记 + AI 内心 OS */
export default function ScreenPage() {
  const snapshot = useGame((s) => s.snapshot)
  const role = useGame((s) => s.role)
  const god = snapshot?.godView

  if (role !== 'screen') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4 px-8">
        <div className="text-5xl">🔒</div>
        <div className="text-lg font-bold">需要大屏权限</div>
        <div className="text-sm text-center" style={{ color: 'var(--text-dim)' }}>
          观战视角必须持有 screenKey（防手机端作弊），请在大屏上重新开房
        </div>
        <button className="btn btn-primary px-6 py-3" onClick={() => (location.hash = '#/join')}>
          去开房
        </button>
      </div>
    )
  }

  if (!snapshot || snapshot.state === 'LOBBY') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4">
        <div className="text-5xl">👁️</div>
        <div className="text-lg font-bold">上帝观战视角已就绪</div>
        <div className="text-sm" style={{ color: 'var(--text-dim)' }}>
          等待玩家扫码入座…
        </div>
        <button className="btn btn-ghost px-5 py-2.5" onClick={() => (location.hash = '#/lobby')}>
          回大厅开桌
        </button>
      </div>
    )
  }

  return (
    <div className="h-full flex gap-4 p-4 scene-ui">
      {/* 左：桌面 */}
      <div className="flex-1 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <Bartender />
          <TurnTimer />
        </div>
        <DrinkRoulette showQueue />
        {snapshot.auditEnabled && <AuditVotePanel />}
        {snapshot.auditEnabled && <AuditHistoryPanel />}
        <div className="grid grid-cols-2 gap-3 flex-1 content-start">
          {snapshot.seats.map((seat) => (
            <SeatCard key={seat.seatId} seat={seat} showCamp={!!god} />
          ))}
        </div>
        <div className="text-[11px] text-center" style={{ color: 'var(--text-dim)' }}>
          ☠️ = 毒酒透视 · 红标 = AI 拟态客 · 🔗 = 被手铐 · ⚡ = 离线
        </div>
      </div>

      {/* 右：内心 OS + 聊天 */}
      <div className="w-[340px] flex flex-col gap-3">
        <div className="panel px-4 py-3">
          <div className="text-[11px] font-semibold tracking-widest mb-2" style={{ color: 'var(--accent)' }}>
            🤖 AI 撒谎 OS · 实时内心
          </div>
          {(god?.aiThoughts ?? []).slice(-4).reverse().map((t, i) => {
            const seat = snapshot.seats.find((s) => s.seatId === t.seatId)
            return (
              <div key={t.ts + i} className="flex items-start gap-2 mb-2">
                <span className="text-lg">🤖</span>
                <div className="flex-1">
                  <div className="text-[11px] font-bold" style={{ color: 'var(--accent)' }}>
                    {t.seatId + 1}号 · {seat?.nickname}
                  </div>
                  <div
                    className="text-[13px] leading-snug mt-0.5 px-3 py-2 rounded-xl"
                    style={{ background: 'rgba(255,46,99,0.08)', border: '1px solid rgba(255,46,99,0.25)' }}
                  >
                    "{t.text}"
                  </div>
                </div>
              </div>
            )
          })}
          {(!god?.aiThoughts || god.aiThoughts.length === 0) && (
            <div className="text-[12px]" style={{ color: 'var(--text-dim)' }}>
              AI 还在酝酿坏心思…
            </div>
          )}
        </div>
        <div className="flex-1 min-h-0">
          <ChatPanel />
        </div>
      </div>
    </div>
  )
}
