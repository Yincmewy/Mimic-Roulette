import { useGame } from '../store'
import { A } from '../assets'

/** 转盘：像素酒杯（玩家端剪影 / 大屏透视红绿）；当前杯用 webp 待机动画 */
export default function DrinkRoulette({ showQueue = false }: { showQueue?: boolean }) {
  const drinks = useGame((s) => s.snapshot?.drinks)
  const queue = useGame((s) => s.snapshot?.godView?.drinksQueue)
  const round = useGame((s) => s.snapshot?.round)
  const selectTarget = useGame((s) => s.selectTarget)
  const useItem = useGame((s) => s.useItem)

  if (!drinks) return null

  const drunk = drinks.total - drinks.remaining
  const cups = Array.from({ length: drinks.total }, (_, i) => {
    const kind = showQueue ? queue?.[i - drunk] : undefined
    return { drunk: i < drunk, kind }
  })

  return (
    <div className="panel px-3 py-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold tracking-wider" style={{ color: 'var(--gold)' }}>
          第 {round} 轮 · 恶魔转盘
        </span>
        <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
          剩 {drinks.remaining} 杯：
          <span style={{ color: 'var(--green)' }}> {drinks.safeLeft} 安全</span>
          {' + '}
          <span style={{ color: 'var(--accent)' }}>{drinks.poisonLeft} 毒</span>
          {drinks.currentDoubled && <span style={{ color: 'var(--accent)' }}> · 🔥加倍</span>}
        </span>
      </div>
      <div className="flex items-center justify-center gap-1 flex-wrap">
        {cups.map((c, i) => {
          const isCurrent = i === drunk
          const kind = c.kind ?? 'unknown'
          const img = isCurrent && !c.drunk ? A.animDrink(kind) : A.drink(kind)
          // swapIndex 约束：1 ≤ swapIndex < remaining（0 为当前杯，不可选）
          const swappable = selectTarget === 'swap' && !c.drunk && !isCurrent
          return (
            <button
              key={i}
              disabled={c.drunk || !swappable}
              onClick={() => {
                if (swappable) useItem('swap', undefined, i - drunk)
              }}
              className="transition-transform active:scale-90"
              style={{
                opacity: c.drunk ? 0.15 : 1,
                filter: c.drunk ? 'grayscale(1)' : undefined,
                cursor: swappable ? 'pointer' : 'default',
              }}
              title={showQueue && !c.drunk ? (c.kind === 'poison' ? '毒酒' : '安全') : ''}
            >
              <img
                src={img}
                alt=""
                draggable={false}
                className={`w-[34px] h-[34px] ${isCurrent ? 'cup-current' : ''}`}
              />
            </button>
          )
        })}
        {selectTarget === 'swap' && (
          <span className="text-[10px] w-full text-center" style={{ color: 'var(--gold)' }}>
            点一个位置，与当前杯互换
          </span>
        )}
      </div>
    </div>
  )
}
