import { useGame } from '../store'
import { A, charOfSeat } from '../assets'
import type { SeatPublic } from '../types'
import { Pixel } from './PixelArt'

export default function SeatCard({ seat, showCamp = false, onPick, selectable = false }: {
  seat: SeatPublic
  showCamp?: boolean
  onPick?: (seatId: number) => void
  selectable?: boolean
}) {
  const snapshot = useGame(s => s.snapshot)
  const mySeatId = useGame(s => s.mySeatId)
  const camp = showCamp ? snapshot?.godView?.camps[String(seat.seatId)] : seat.revealed
  const active = snapshot?.state === 'PLAYER_TURN' && snapshot.currentTurnSeat === seat.seatId
  const mine = seat.seatId === mySeatId
  const targeting = useGame(s => s.selectTarget)
  const avatar = camp ? A.char(charOfSeat(seat.seatId), camp === 'ai' ? 'smug' : 'normal') : A.anonymous
  return (
    <button data-seat={seat.seatId} disabled={!selectable} onClick={() => onPick?.(seat.seatId)}
      className={`seat ${active ? 'active' : ''} ${seat.alive ? '' : 'out'} ${selectable ? 'choose' : ''}`}>
      <div className="portrait">
        <img src={avatar} alt="" draggable={false} />
        <b>{seat.seatId + 1}</b>
      </div>
      <div className="seat-info">
        <div className="identity">
          {mine && <strong>我</strong>}
          {camp && <strong className={camp}>{camp === 'ai' ? 'AI' : '真人'}</strong>}
          <span>{seat.nickname}</span>
        </div>
        <div className="health">
          <div role="img" aria-label={`生命值 ${seat.hp} / ${seat.maxHp}`}>
            {Array.from({ length: seat.maxHp }, (_, i) => (
              <img key={i} src={i < seat.hp ? A.sanityFull : A.sanityEmpty} alt="" draggable={false} />
            ))}
          </div>
          <span aria-label={`${seat.itemCount} 件道具`}><Pixel name="bag" size={15} />{seat.itemCount}</span>
        </div>
        <div className="condition">
          {!seat.alive ? '已出局' : <>
            {selectable ? <b>{targeting === 'toast' ? '敬酒' : targeting === 'handcuff' ? '铐住' : '指认'}</b> : active && <b>行动中</b>}
            {seat.handcuffed && <span>被铐</span>}
            {!seat.connected && <span>离线</span>}
            {seat.accuseUsed && <span>已拍桌</span>}
            {seat.isTyping && <span>发言中</span>}
          </>}
        </div>
      </div>
    </button>
  )
}
