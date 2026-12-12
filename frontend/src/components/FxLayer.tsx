import { useEffect, useState } from 'react'
import { useGame } from '../store'
import { A, charOfSeat } from '../assets'
import { AuditClue } from './AuditPanel'

/** 毒酒、揭穿、拍桌及回合播报。 */
export default function FxLayer() {
  const redFlash = useGame((s) => s.fx.redFlash)
  const glitch = useGame((s) => s.fx.glitch)
  const accuse = useGame((s) => s.fx.accuse)
  const banner = useGame((s) => s.fx.banner)
  const auditFx = useGame((s) => s.fx.auditFx)
  const clearAccuse = useGame((s) => s.clearAccuse)
  const clearBanner = useGame((s) => s.clearBanner)
  const clearAuditFx = useGame((s) => s.clearAuditFx)

  const isScreen = useGame((s) => s.role === 'screen')
  const choosing = useGame(s => !!s.selectTarget)
  const gameOver = useGame(s => !!s.gameOver)
  const [banners, setBanners] = useState<string[]>([])

  const [poisonFrame, setPoisonFrame] = useState(0)
  const [revealFrame, setRevealFrame] = useState(0)
  useEffect(() => {
    if (redFlash) setPoisonFrame(redFlash)
    if (glitch) setRevealFrame(glitch)
  }, [redFlash, glitch])
  useEffect(() => {
    if (!poisonFrame) return
    const t = window.setTimeout(() => setPoisonFrame(0), 900)
    return () => clearTimeout(t)
  }, [poisonFrame])
  useEffect(() => {
    if (!revealFrame) return
    const t = window.setTimeout(() => setRevealFrame(0), 1600)
    return () => clearTimeout(t)
  }, [revealFrame])

  // 保留紧邻的两步大屏播报，后续动作不会立即覆盖刚出现的道具提示。
  useEffect(() => {
    if (!banner) {
      setBanners([])
      return
    }
    setBanners(previous => isScreen ? [...previous.slice(-1), banner] : [banner])
    const t = window.setTimeout(clearBanner, 2400)
    return () => clearTimeout(t)
  }, [banner, isScreen, clearBanner])

  // 拍桌冻结 4s 后清除
  useEffect(() => {
    if (!accuse) return
    const t = window.setTimeout(clearAccuse, 4200)
    return () => clearTimeout(t)
  }, [accuse, clearAccuse])

  // 对账结果浮层 3.5s 自动关闭（常驻记录在 auditHistory）
  useEffect(() => {
    if (!auditFx) return
    const t = window.setTimeout(clearAuditFx, 3500)
    return () => clearTimeout(t)
  }, [auditFx, clearAuditFx])

  if (gameOver) return null
  return (
    <>
      {/* 毒酒红闪（webp 动画，key 重触发） */}
      {!!poisonFrame && (
        <img
          key={`poison-${poisonFrame}`}
          src={A.fxPoison}
          alt=""
          className="fx-art fixed inset-0 w-full h-full object-cover pointer-events-none z-[95]"
        />
      )}

      {/* 揭穿 AI 故障 */}
      {!!revealFrame && (
        <img
          key={`reveal-${revealFrame}`}
          src={A.fxReveal}
          alt=""
          className="fx-art fixed inset-0 w-full h-full object-cover pointer-events-none z-[96]"
        />
      )}

      {/* 指认结果到达之前保持匿名。 */}
      {accuse && (
        <>
          <img
            key={`freeze-${accuse.targetSeat}`}
            src={A.fxFreeze}
            alt=""
            className="fx-art fixed inset-0 w-full h-full object-cover pointer-events-none z-[93]"
          />
          <div className="accuse-freeze">
            <div>
              <img key={String(accuse.success)} alt="" src={accuse.success == null ? A.anonymous :
                A.char(charOfSeat(accuse.targetSeat), accuse.success ? 'shock' : 'normal')} />
              <div className="text-base mb-2">指认 {accuse.targetSeat + 1} 号</div>
              <div className="text-2xl font-bold" style={{ color: 'var(--accent)' }}>
                {accuse.success == null ? '等 待 揭 面' : accuse.success ? '揭 穿 成 功' : '冤 枉 真 人'}
              </div>
            </div>
          </div>
        </>
      )}

      {/* 酒保对账结果浮层（3.5s 非阻塞，可继续操作） */}
      {auditFx && !choosing && (
        <div className="absolute left-1/2 top-[18%] -translate-x-1/2 z-[97] pointer-events-none w-[320px] max-w-[92vw]">
          <div className="resolve-banner panel px-4 py-3 text-center" style={{ animationDuration: '3.5s' }}>
            <div className="text-[12px] font-bold mb-1" style={{ color: 'var(--violet)' }}>
              酒保对账结果　 第 {auditFx.auditId} 次
            </div>
            <div className="text-[12px] mb-1" style={{ color: 'var(--text-dim)' }}>
              亮票：[{auditFx.votes.map((v, i) => `${i + 1}号${{ TRUST: '信', DOUBT: '疑', ABSTAIN: '弃', OUT: '亡' }[v] ?? v}`).join(' ')}]
            </div>
            <div className="text-[14px] font-bold" style={{ color: 'var(--gold)' }}>
              <AuditClue result={auditFx} />
            </div>
            {banner && <div className="mt-1 text-[13px]">{banner}</div>}
          </div>
        </div>
      )}

      {banner && !auditFx && !choosing && (
        <div role="status" className={`game-banner ${isScreen ? 'public-banner' : ''}`}>
          <div key={banner} className="resolve-banner panel px-4 py-2 text-center font-bold">
            {banners.map((line, index) => <div key={index}>{line}</div>)}
          </div>
        </div>
      )}
    </>
  )
}
