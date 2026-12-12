import { useLayoutEffect, useRef } from 'react'
import { useGame, type FX } from '../store'
import { A } from '../assets'
import { useReducedMotion } from './GameUI'
import DrinkRoulette from './DrinkRoulette'
import SeatCard from './SeatCard'
import { AuditVotePanel } from './AuditPanel'

function ServedDrink({ drink }: { drink: NonNullable<FX['drink']> }) {
  const ref = useRef<HTMLImageElement>(null)
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    const img = ref.current
    const table = img?.parentElement
    if (!img || !table || reduced) return
    const cup = table.querySelectorAll('.cups img')[drink.index]
    const seat = table.querySelector(`[data-seat="${drink.result.drinkerSeat}"] .portrait`)
    if (!cup || !seat) return
    const origin = table.getBoundingClientRect()
    const from = cup.getBoundingClientRect()
    const to = seat.getBoundingClientRect()
    const size = from.height
    const x = from.left + (from.width - size) / 2 - origin.left
    const y = from.top - origin.top
    const dx = to.left + (to.width - size) / 2 - origin.left - x
    const dy = to.top + (to.height - size) / 2 - origin.top - y
    Object.assign(img.style, { left: x + 'px', top: y + 'px', width: size + 'px' })
    const animation = img.animate([
      { transform: 'translate(0,0)', opacity: 1 },
      { transform: `translate(${dx / 2}px,${dy / 2 - size * .55}px) rotate(-8deg)`, opacity: 1, offset: .38 },
      { transform: `translate(${dx}px,${dy}px) rotate(12deg)`, opacity: 1, offset: .76 },
      { transform: `translate(${dx}px,${dy}px) rotate(28deg) scale(.7)`, opacity: 0 },
    ], { duration: 780, easing: 'ease-in-out' })
    return () => animation.cancel()
  }, [drink, reduced])
  return <img ref={ref} className="served" alt="" src={A.drink(drink.result.drinkResult)} />
}

export default function GameTable({ screen = false }: { screen?: boolean }) {
  const snapshot = useGame(s => s.snapshot)
  const drink = useGame(s => s.fx.drink)
  const mySeatId = useGame(s => s.mySeatId)
  const selectTarget = useGame(s => s.selectTarget)
  const act = useGame(s => s.act)
  const useItem = useGame(s => s.useItem)
  const accuse = useGame(s => s.accuse)
  if (!snapshot) return null

  const onSeatPick = (id: number) => {
    if (selectTarget === 'toast') act('TOAST_OTHER', id)
    if (selectTarget === 'handcuff') useItem('handcuff', id)
    if (selectTarget === 'accuse') accuse(id)
  }
  const choosing = !screen && snapshot.state === 'PLAYER_TURN' && selectTarget && selectTarget !== 'swap'
  const seats = [...snapshot.seats].sort((a, b) => a.seatId - b.seatId)
  return (
    <div className="playfield">
      {seats.map(seat => <SeatCard key={seat.seatId} seat={seat} showCamp={screen}
        selectable={!!choosing && seat.alive && seat.seatId !== mySeatId} onPick={onSeatPick} />)}
      <DrinkRoulette showQueue={screen} />
      {drink && <ServedDrink drink={drink} />}
      {snapshot.auditEnabled && <AuditVotePanel />}
    </div>
  )
}
