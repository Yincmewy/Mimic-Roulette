import { useGame } from '../store'
import TurnTimer from './TurnTimer'
import { GameTools } from './GameUI'

const phases = {
  LOBBY: '等待开桌', ROUND_INTRO: '酒保正在发牌', ACTION_RESOLVE: '揭晓杯底',
  ACCUSE_FREEZE: '拍桌指认', GAME_OVER: '本局结束', AUDIT_VOTE: '酒保对账',
}

export default function Bartender() {
  const snapshot = useGame(s => s.snapshot)
  const mySeatId = useGame(s => s.mySeatId)
  if (!snapshot) return null
  const current = snapshot.currentTurnSeat
  const turn = current === mySeatId ? '轮到你了' : `${(current ?? 0) + 1} 号行动`
  return <header className="turn-head">
    <span>第 {snapshot.round} 轮</span>
    <b aria-live="polite">{snapshot.state === 'PLAYER_TURN' ? turn : phases[snapshot.state]}</b>
    <TurnTimer />
    <GameTools rules />
  </header>
}
