import { useEffect, useRef, useState } from 'react'
import { remainingSeconds, useGame } from '../store'
import { sfx } from '../audio'

/** 倒计时：deadline + clockOffset；回合 ≤5s 滴答；对账投票 10s 单独显示 */
export default function TurnTimer() {
  const deadline = useGame((s) => s.snapshot?.deadline)
  const state = useGame((s) => s.snapshot?.state)
  const offset = useGame((s) => s.clockOffset)
  const [left, setLeft] = useState(25)
  const lastTick = useRef(0)

  useEffect(() => {
    if (state !== 'PLAYER_TURN' && state !== 'AUDIT_VOTE') return
    if (!deadline) return
    const tick = () => {
      const v = remainingSeconds(deadline, offset)
      setLeft(v)
      if (state === 'PLAYER_TURN' && v > 0 && v <= 5 && v !== lastTick.current) {
        lastTick.current = v
        sfx.tick()
      }
    }
    tick()
    const t = window.setInterval(tick, 250)
    return () => clearInterval(t)
  }, [state, deadline, offset])

  if (state !== 'PLAYER_TURN' && state !== 'AUDIT_VOTE') return null

  const total = state === 'AUDIT_VOTE' ? 10 : 25
  const pct = Math.min(1, left / total)
  const r = 22
  const c = 2 * Math.PI * r
  const color = state === 'AUDIT_VOTE' ? 'var(--violet)' : left <= 5 ? 'var(--accent)' : 'var(--gold)'

  return (
    <div className="flex items-center gap-2">
      <svg width="46" height="46" viewBox="0 0 52 52" className="-rotate-90">
        <circle cx="26" cy="26" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="4" />
        <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          style={{ transition: 'stroke-dashoffset 0.25s linear' }}
        />
      </svg>
      <div className="text-xl font-bold tabular-nums" style={{ color }}>
        {left}
      </div>
    </div>
  )
}
