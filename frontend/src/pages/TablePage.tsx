import { useEffect } from 'react'
import { useGame } from '../store'
import { ITEM_META, ITEM_ORDER } from '../items'
import { A } from '../assets'
import Bartender from '../components/Bartender'
import GameTable from '../components/GameTable'
import ChatPanel from '../components/ChatPanel'
import { useReducedMotion } from '../components/GameUI'
import { AuditHistoryPanel } from '../components/AuditPanel'

const SELECT_HINT: Record<string, string> = {
  swap: '选择要与当前杯互换的酒杯',
  toast: '选择要敬酒的对象',
  handcuff: '选择要铐住的玩家',
  accuse: '选择要拍桌指认的玩家',
}

/** 牌桌主界面（手机竖屏） */
export default function TablePage() {
  const snapshot = useGame((s) => s.snapshot)
  const mySeatId = useGame((s) => s.mySeatId)
  const selectTarget = useGame((s) => s.selectTarget)
  const setSelectTarget = useGame((s) => s.setSelectTarget)
  const act = useGame((s) => s.act)
  const useItem = useGame((s) => s.useItem)
  const reduced = useReducedMotion()

  useEffect(() => {
    if (!selectTarget) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setSelectTarget(null)
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [selectTarget, setSelectTarget])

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
    return <div className="center-message">
      <button className="btn" onClick={() => (location.hash = '#/lobby')}>回到房间</button>
    </div>
  }

  const you = snapshot.you
  const alive = snapshot.seats.some(seat => seat.seatId === mySeatId && seat.alive)
  const playing = alive && snapshot.state === 'PLAYER_TURN'
  const myTurn = playing && snapshot.currentTurnSeat === mySeatId
  const left = you?.accuseLeft ?? 0

  return (
    <main className="handheld">
      <div className="player-area">
        <Bartender />
        <GameTable />
        {you && you.knowledge.length > 0 && (
          <div className="intel">
            <span>窥视记录（调包后可能失效）</span>
            {you.knowledge.map((k, i) => (
              <b key={i}>{k.cupOffset === 0 ? '当前杯' : `后面第 ${k.cupOffset} 杯`}　{k.result === 'poison' ? '毒酒' : '安全'}</b>
            ))}
          </div>
        )}
        <div className="player-log panel">
          <ChatPanel />
          <AuditHistoryPanel />
        </div>
        <section className="controls" aria-label="回合操作">
          {selectTarget ? (
            <div className="pick-hint">
              <strong role="status">{SELECT_HINT[selectTarget]}</strong>
              <button className="btn" onClick={() => setSelectTarget(null)}>取消</button>
            </div>
          ) : (
            <>
              <div className="inventory">
                {ITEM_ORDER.map(it => {
                  const owned = you?.items.filter(x => x === it).length ?? 0
                  const disabled = !owned || !myTurn || (it === 'swap' && snapshot.drinks.remaining < 2) ||
                    (it === 'double' && snapshot.drinks.currentDoubled)
                  return (
                    <button key={it} className={owned ? 'btn owned' : 'btn'} disabled={disabled} title={ITEM_META[it].desc}
                      aria-label={`${ITEM_META[it].name}，剩余 ${owned} 件`}
                      onClick={() => {
                        if (it === 'peek' || it === 'double') useItem(it)
                        else setSelectTarget(it)
                      }}>
                      <img src={disabled || reduced ? A.item(it) : A.animItem(it)} alt="" draggable={false} />
                      <span>{ITEM_META[it].short} ×{owned}</span>
                    </button>
                  )
                })}
              </div>
              <div className="actions">
                <button className="btn btn-primary" disabled={!myTurn} onClick={() => act('DRINK_SELF')}>自饮</button>
                <button className="btn" disabled={!myTurn} onClick={() => setSelectTarget('toast')}>敬酒</button>
                <button className="btn btn-gold" disabled={!playing || !left} onClick={() => setSelectTarget('accuse')}>
                  {left ? `拍桌指认 ×${left}` : '已拍桌'}
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
