import { useGame } from '../store'
import { A } from '../assets'
import { useReducedMotion } from './GameUI'

export default function DrinkRoulette({ showQueue = false }: { showQueue?: boolean }) {
  const drinks = useGame(s => s.snapshot?.drinks)
  const round = useGame(s => s.snapshot?.round)
  const queue = useGame(s => s.snapshot?.godView?.drinksQueue)
  const selectTarget = useGame(s => s.selectTarget)
  const useItem = useGame(s => s.useItem)
  const reduced = useReducedMotion()
  if (!drinks) return null

  const drunk = drinks.total - drinks.remaining
  return (
    <section className="tray" aria-label="酒杯顺序">
      <div className="cup-count">
        <span>安全 {drinks.safeLeft}</span>
        <span>毒酒 {drinks.poisonLeft}</span>
        {drinks.currentDoubled && <b>本杯加倍</b>}
      </div>
      <div className="cups" key={round}>
        {Array.from({ length: drinks.total }, (_, i) => {
          const offset = i - drunk
          const kind = (showQueue && queue?.[offset]) || 'unknown'
          const swappable = selectTarget === 'swap' && offset > 0
          const label = offset < 0 ? '已喝' : kind === 'unknown' ? '未知' : kind === 'safe' ? '安全' : '毒酒'
          return (
            <button key={i} disabled={!swappable} className={offset < 0 ? 'empty' : offset === 0 ? 'current' : ''}
              aria-label={`第 ${i + 1} 杯，${label}${swappable ? '，调包' : ''}`}
              onClick={() => useItem('swap', undefined, offset)}>
              <img src={offset === 0 && !reduced ? A.animDrink(kind) : A.drink(kind)} alt="" draggable={false} />
              <span>{swappable ? '调包' : showQueue ? label : offset === 0 ? '当前' : i + 1}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
