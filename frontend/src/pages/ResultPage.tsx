import { useGame } from '../store'
import { A, charOfSeat, CHARACTER_THEME } from '../assets'

const REASON_TEXT: Record<string, string> = {
  all_ai_eliminated: '揪出所有 AI 拟态客',
  last_human_standing: '成为场上唯一存活者',
  all_human_eliminated: 'AI 淘汰了所有真人',
}

/** 结算复盘页：胜负 + 全员阵营 + AI 撒谎高光（公开聊天 vs 内心 OS 反差） */
export default function ResultPage() {
  const gameOver = useGame((s) => s.gameOver)
  const roomId = useGame((s) => s.roomId)

  if (!gameOver) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-3">🍷</div>
          <button className="btn btn-primary px-6 py-3" onClick={() => (location.hash = '#/lobby')}>
            回到房间
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col items-center justify-center px-8 overflow-y-auto py-6">
      <div className="text-center mb-6">
        <div className="text-6xl mb-3">{gameOver.winner === 'human' ? '🎉' : '🤖'}</div>
        <h1 className="text-3xl font-black neon-flicker">
          {gameOver.winner === 'human' ? '真人阵营获胜' : 'AI 拟态客获胜'}
        </h1>
        <div className="text-[13px] mt-2" style={{ color: 'var(--text-dim)' }}>
          {REASON_TEXT[gameOver.reason] ?? ''}
        </div>
      </div>

      {/* 阵营复盘（角色立绘揭面） */}
      <div className="w-full max-w-sm space-y-2 mb-6">
        {gameOver.seats.map((s) => (
          <div
            key={s.seatId}
            className="panel flex items-center justify-between px-3 py-2.5"
            style={{ borderColor: s.camp === 'ai' ? 'rgba(255,46,99,0.5)' : undefined }}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-[44px] h-[56px] overflow-hidden flex items-center justify-center bg-black/40 shrink-0">
                <img
                  src={A.char(charOfSeat(s.seatId), s.camp === 'ai' ? 'smug' : 'normal')}
                  alt=""
                  draggable={false}
                  className="w-full h-full object-cover"
                  style={{ filter: s.alive ? undefined : 'grayscale(0.9)' }}
                />
              </div>
              <div>
                <div className="text-[14px] font-bold">
                  {s.nickname} {!s.alive && <span style={{ color: 'var(--text-dim)' }}>· 已淘汰</span>}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-dim)' }}>
                  {CHARACTER_THEME[charOfSeat(s.seatId)]}
                </div>
              </div>
            </div>
            <div
              className="text-[12px] font-bold px-2 py-1 rounded"
              style={
                s.camp === 'ai'
                  ? { background: 'rgba(255,46,99,0.18)', color: 'var(--accent)' }
                  : { background: 'rgba(126,240,176,0.12)', color: 'var(--green)' }
              }
            >
              {s.camp === 'ai' ? 'AI 拟态客' : '真人玩家'}
            </div>
          </div>
        ))}
      </div>

      {/* AI 撒谎高光：公开嘴炮 vs 内心 OS 反差 */}
      {gameOver.highlights.length > 0 && (
        <div className="w-full max-w-sm mb-8">
          <div className="text-[11px] tracking-widest mb-2" style={{ color: 'var(--gold)' }}>
            ✨ AI 撒谎高光时刻
          </div>
          {gameOver.highlights.map((h, i) => (
            <div key={i} className="panel px-4 py-3 mb-2" style={{ borderColor: 'rgba(255,209,102,0.35)' }}>
              <div className="text-[12px] font-bold" style={{ color: 'var(--gold)' }}>
                {h.seatId + 1}号 · 第 {h.round} 轮
              </div>
              <div className="text-[12px] mt-1">
                💬 公开说：<span style={{ color: 'var(--text)' }}>"{h.publicChat}"</span>
              </div>
              <div className="text-[12px] mt-0.5">
                🧠 实际想：<span style={{ color: 'var(--accent)' }}>"{h.innerThought}"</span>
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-dim)' }}>
                真相：{h.truth === 'poison' ? '☠️ 那杯其实是毒酒' : '🍹 那杯其实是安全酒'}
              </div>
            </div>
          ))}
        </div>
      )}

      <button
        className="btn btn-primary px-8 py-3 text-[15px]"
        onClick={() => {
          location.hash = '#/join'
        }}
      >
        🍸 再来一局（房间 {roomId} 将解散）
      </button>
    </div>
  )
}
