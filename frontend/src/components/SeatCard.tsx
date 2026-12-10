import { useGame } from '../store'
import { A, charOfSeat } from '../assets'
import type { SeatPublic } from '../types'

/** 座位卡：像素头像（对局中统一匿名 / 复盘与大厅显示角色立绘）+ 理智心 + 状态标记 */
export default function SeatCard({
  seat,
  showCamp = false,
  onPick,
  selectable = false,
  showIdentity = false,
}: {
  seat: SeatPublic
  showCamp?: boolean
  onPick?: (seatId: number) => void
  selectable?: boolean
  /** 显示角色立绘（大厅 / 复盘 / 已揭面时） */
  showIdentity?: boolean
}) {
  const godView = useGame((s) => s.snapshot?.godView)
  const camp = showCamp && godView ? godView.camps[String(seat.seatId)] : undefined
  const mySeatId = useGame((s) => s.mySeatId)
  const snapshot = useGame((s) => s.snapshot)
  const isTurn = snapshot?.state === 'PLAYER_TURN' && snapshot.currentTurnSeat === seat.seatId
  const isMine = seat.seatId === mySeatId
  const revealed = seat.revealed !== null
  const avatar = showIdentity || revealed ? A.char(charOfSeat(seat.seatId), revealed && seat.revealed === 'ai' ? 'smug' : 'normal') : A.anonymous

  return (
    <button
      onClick={() => selectable && onPick?.(seat.seatId)}
      className={`panel relative w-full px-2.5 py-2 text-left transition-all ${
        selectable ? 'hover:brightness-125 active:scale-95 cursor-pointer' : 'cursor-default'
      } ${isTurn ? 'turn-active' : ''}`}
      style={{
        opacity: seat.alive ? 1 : 0.5,
        filter: seat.alive ? undefined : 'grayscale(0.85)',
      }}
    >
      <div className="flex items-center gap-2.5">
        {/* 头像 */}
        <div className="relative shrink-0 w-[46px] h-[58px] overflow-hidden flex items-center justify-center bg-black/40">
          <img
            src={avatar}
            alt=""
            className={`w-full h-full object-cover ${isTurn ? 'cup-current' : ''}`}
            draggable={false}
          />
          {!seat.connected && (
            <span className="absolute top-0 right-0 text-[10px]">⚡</span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-bold truncate">
              {seat.seatId + 1}号 · {seat.nickname}
            </span>
            {isMine && (
              <span className="text-[9px] px-1 rounded" style={{ background: 'rgba(255,209,102,0.2)', color: 'var(--gold)' }}>
                我
              </span>
            )}
            {camp === 'ai' && (
              <span className="text-[9px] px-1 rounded" style={{ background: 'rgba(255,46,99,0.25)', color: 'var(--accent)' }}>
                AI
              </span>
            )}
            {camp === 'human' && (
              <span className="text-[9px] px-1 rounded" style={{ background: 'rgba(126,240,176,0.15)', color: 'var(--green)' }}>
                真人
              </span>
            )}
            {seat.handcuffed && <span className="text-[11px]">🔗</span>}
          </div>
          {/* 理智心（像素素材） */}
          <div className="flex items-center gap-0.5 mt-0.5">
            {Array.from({ length: seat.maxHp }, (_, i) => (
              <img
                key={i}
                src={i < seat.hp ? A.sanityFull : A.sanityEmpty}
                alt=""
                className="w-[14px] h-[14px]"
                draggable={false}
              />
            ))}
            {!seat.alive && <span className="text-[10px] ml-1" style={{ color: 'var(--text-dim)' }}>已淘汰</span>}
            <span className="ml-auto text-[10px]" style={{ color: 'var(--text-dim)' }}>
              🎒{seat.itemCount}
            </span>
            {seat.accuseUsed && <span className="text-[10px]">✋</span>}
          </div>
        </div>
      </div>
      {seat.isTyping && (
        <div className="absolute right-2 bottom-1.5 flex gap-0.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="typing-dot w-1 h-1 rounded-full inline-block" style={{ background: 'var(--accent)' }} />
          ))}
        </div>
      )}
    </button>
  )
}
