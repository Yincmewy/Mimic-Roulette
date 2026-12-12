import { useEffect } from 'react'
import { useGame } from '../store'
import { ITEM_META, ITEM_ORDER } from '../items'
import { A } from '../assets'
import Bartender from '../components/Bartender'
import DrinkRoulette from '../components/DrinkRoulette'
import SeatCard from '../components/SeatCard'
import ChatPanel from '../components/ChatPanel'
import TurnTimer from '../components/TurnTimer'
import { AuditVotePanel, AuditHistoryPanel } from '../components/AuditPanel'

const SELECT_HINT: Record<string, string> = {
  toast: '👆 选择要敬酒的对象',
  handcuff: '👆 选择要铐住的玩家',
  accuse: '👆 选择要拍桌指认的玩家',
}

/** 牌桌主界面（手机竖屏） */
export default function TablePage() {
  const snapshot = useGame((s) => s.snapshot)
  const mySeatId = useGame((s) => s.mySeatId)
  const selectTarget = useGame((s) => s.selectTarget)
  const setSelectTarget = useGame((s) => s.setSelectTarget)
  const act = useGame((s) => s.act)
  const useItem = useGame((s) => s.useItem)
  const accuse = useGame((s) => s.accuse)

  // 屏幕常亮
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let disposed = false
    const request = () => {
      navigator.wakeLock?.request('screen').then((next) => {
        if (disposed || (lock && !lock.released)) return next.release()
        lock = next
      }).catch(() => {})
    }
    request()
    const onVis = () => {
      if (document.visibilityState === 'visible') request()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVis)
      lock?.release().catch(() => {})
    }
  }, [])

  if (!snapshot || snapshot.state === 'LOBBY') {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-3">🥂</div>
          <button className="btn btn-primary px-6 py-3" onClick={() => (location.hash = '#/lobby')}>
            回到房间
          </button>
        </div>
      </div>
    )
  }

  const you = snapshot.you
  const alive = snapshot.seats.some((seat) => seat.seatId === mySeatId && seat.alive)
  const isMyTurn = alive && snapshot.state === 'PLAYER_TURN' && snapshot.currentTurnSeat === mySeatId
  const myItems = you?.items ?? []
  const targeting = selectTarget !== null
  const turnPlayer = snapshot.seats.find((s) => s.seatId === snapshot.currentTurnSeat)

  const seatSelectable =
    (selectTarget === 'toast' || selectTarget === 'handcuff' || selectTarget === 'accuse') &&
    snapshot.state !== 'GAME_OVER'

  const onSeatPick = (seatId: number) => {
    if (selectTarget === 'toast') act('TOAST_OTHER', seatId)
    else if (selectTarget === 'handcuff') useItem('handcuff', seatId)
    else if (selectTarget === 'accuse') accuse(seatId)
  }

  return (
    <div className="h-full flex flex-col px-3 py-3 gap-2.5 max-w-md mx-auto scene-ui">
      <div className="flex items-center justify-between">
        <Bartender />
        <TurnTimer />
      </div>

      <DrinkRoulette />

      {/* 酒保对账投票（AUDIT_VOTE） */}
      {snapshot.auditEnabled && <AuditVotePanel />}

      {snapshot.state === 'ROUND_INTRO' && (
        <div className="panel px-3 py-2 text-center text-[12px]" style={{ borderColor: 'var(--gold)', color: 'var(--gold)' }}>
          洗牌中… 明牌配比：{snapshot.drinks.total} 杯 = {snapshot.drinks.safeLeft} 安全 + {snapshot.drinks.poisonLeft} 毒
        </div>
      )}

      {/* 窥视情报（可能已过期） */}
      {you && you.knowledge.length > 0 && (
        <div className="panel px-3 py-2">
          <div className="text-[10px] tracking-widest mb-1" style={{ color: 'var(--text-dim)' }}>
            👁️ 我的情报 <span style={{ color: 'var(--gold)' }}>（调包后可能失效）</span>
          </div>
          {you.knowledge.map((k, i) => (
            <div key={i} className="text-[12px]">
              第 {k.round} 轮·距当前杯 {k.cupOffset} 杯：<span style={{ color: k.result === 'poison' ? 'var(--accent)' : 'var(--green)' }}>{k.result === 'poison' ? '☠️ 毒酒' : '🍹 安全'}</span>
            </div>
          ))}
        </div>
      )}

      {/* 座位 2x2 */}
      <div className="grid grid-cols-2 gap-2.5">
        {snapshot.seats.map((seat) => (
          <SeatCard
            key={seat.seatId}
            seat={seat}
            selectable={seatSelectable && seat.alive && seat.seatId !== mySeatId}
            onPick={onSeatPick}
          />
        ))}
      </div>

      {/* 对账记录 */}
      {snapshot.auditEnabled && <AuditHistoryPanel />}

      {/* 聊天室 */}
      <div className="flex-1 min-h-0">
        <ChatPanel />
      </div>

      {/* 底部操作区 */}
      <div className="space-y-2 pb-1">
        {targeting && (
          <div className="text-center text-[12px] font-semibold" style={{ color: 'var(--gold)' }}>
            {SELECT_HINT[selectTarget] ?? ''}
            <button className="ml-2 underline" style={{ color: 'var(--text-dim)' }} onClick={() => setSelectTarget(null)}>
              取消
            </button>
          </div>
        )}

        {/* 道具栏 */}
        <div className="flex gap-2 justify-center">
          {ITEM_ORDER.map((it) => {
            const owned = myItems.filter((x) => x === it).length
            const active = selectTarget === it
            return (
              <button
                key={it}
                className={`btn btn-ghost flex-col !gap-0 px-0 w-[56px] h-[56px] ${active ? '!brightness-125' : ''}`}
                disabled={owned === 0 || !isMyTurn || (it === 'swap' && snapshot.drinks.remaining < 2) || (it === 'double' && snapshot.drinks.currentDoubled)}
                onClick={() => {
                  if (!isMyTurn) return
                  if (it === 'peek' || it === 'double') useItem(it)
                  else if (it === 'swap') setSelectTarget(active ? null : 'swap')
                  else setSelectTarget(active ? null : 'handcuff')
                }}
                title={ITEM_META[it].desc}
              >
                <img
                  src={active ? A.animItem(it) : A.item(it)}
                  alt={ITEM_META[it].name}
                  draggable={false}
                  className="w-[30px] h-[30px]"
                />
                <span className="text-[9px] font-bold" style={{ color: 'var(--gold)' }}>
                  ×{owned}
                </span>
              </button>
            )
          })}
        </div>

        {/* 主行动 */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            className="btn btn-primary py-3 text-[15px]"
            disabled={!isMyTurn || snapshot.state !== 'PLAYER_TURN'}
            onClick={() => act('DRINK_SELF')}
          >
            🍹 自己干了
          </button>
          <button
            className="btn btn-violet py-3 text-[15px]"
            disabled={!isMyTurn || snapshot.state !== 'PLAYER_TURN'}
            onClick={() => setSelectTarget(selectTarget === 'toast' ? null : 'toast')}
          >
            🥂 敬给别人
          </button>
        </div>
        <button
          className="btn btn-gold w-full py-2.5 text-[13px]"
          disabled={!alive || snapshot.state !== 'PLAYER_TURN' || (you?.accuseLeft ?? 0) <= 0}
          onClick={() => setSelectTarget(selectTarget === 'accuse' ? null : 'accuse')}
          title={snapshot.state !== 'PLAYER_TURN' ? '只能在回合进行中拍桌' : ''}
        >
          💥 拍桌指认 AI（剩余 {you?.accuseLeft ?? 0} 次）
        </button>

        {snapshot.state === 'PLAYER_TURN' && !isMyTurn && (
          <div className="text-center text-[12px]" style={{ color: 'var(--text-dim)' }}>
            等待 <span style={{ color: 'var(--gold)' }}>{turnPlayer?.nickname}</span> 行动…
            {turnPlayer?.handcuffed && <span style={{ color: 'var(--accent)' }}>（被手铐锁住）</span>}
          </div>
        )}
      </div>
    </div>
  )
}
