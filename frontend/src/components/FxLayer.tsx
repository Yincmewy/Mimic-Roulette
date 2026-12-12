import { useEffect, useState } from 'react'
import { useGame } from '../store'
import { A } from '../assets'

/** 全局特效层：像素素材包 vignette/scanlines 常驻；毒闪/揭穿故障/拍桌冻结用非循环 webp 动画 */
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

  return (
    <>
      {/* 常驻像素特效 */}
      <img
        src={A.scanlines}
        alt=""
        className="fixed inset-0 w-full h-full object-cover pointer-events-none z-[90] opacity-60"
      />
      <img
        src={A.vignette}
        alt=""
        className="fixed inset-0 w-full h-full object-cover pointer-events-none z-[91]"
      />

      {/* 毒酒红闪（webp 动画，key 重触发） */}
      {!!poisonFrame && (
        <img
          key={`poison-${poisonFrame}`}
          src={A.fxPoison}
          alt=""
          className="fixed inset-0 w-full h-full object-cover pointer-events-none z-[95]"
        />
      )}

      {/* 揭穿 AI 故障 */}
      {!!revealFrame && (
        <img
          key={`reveal-${revealFrame}`}
          src={A.fxReveal}
          alt=""
          className="fixed inset-0 w-full h-full object-cover pointer-events-none z-[96]"
        />
      )}

      {/* 拍桌冻结：素材动画 + 目标聚光灯 */}
      {accuse && (
        <>
          <img
            key={`freeze-${accuse.targetSeat}`}
            src={A.fxFreeze}
            alt=""
            className="fixed inset-0 w-full h-full object-cover pointer-events-none z-[93]"
          />
          <div className="accuse-freeze">
            <div
              className="absolute inset-0"
              style={{
                ['--sx' as string]: accuse.targetSeat % 2 === 0 ? '25%' : '75%',
                ['--sy' as string]: accuse.targetSeat < 2 ? '30%' : '62%',
              }}
            />
            <div className="absolute left-1/2 top-[30%] -translate-x-1/2 text-center">
              <div className="text-3xl mb-2">{accuse.success == null ? '🔍' : accuse.success ? '🤖💥' : '😱'}</div>
              <div className="neon-flicker text-2xl font-bold" style={{ color: 'var(--accent)' }}>
                {accuse.success == null ? '等 待 揭 面' : accuse.success ? '揭 穿 成 功' : '冤 枉 真 人'}
              </div>
            </div>
          </div>
        </>
      )}

      {/* 酒保对账结果浮层（3.5s 非阻塞，可继续操作） */}
      {auditFx && (
        <div className="absolute left-1/2 top-[18%] -translate-x-1/2 z-[97] pointer-events-none w-[320px] max-w-[92vw]">
          <div className="resolve-banner panel px-4 py-3 text-center">
            <div className="text-[12px] font-bold mb-1" style={{ color: 'var(--violet)' }}>
              🍸 酒保对账结果 · 第 {auditFx.auditId} 次
            </div>
            <div className="text-[12px] mb-1" style={{ color: 'var(--text-dim)' }}>
              亮票：[{auditFx.votes.map((v, i) => `${i + 1}号${{ TRUST: '信', DOUBT: '疑', ABSTAIN: '弃', OUT: '亡' }[v] ?? v}`).join(' ')}]
            </div>
            <div className="text-[14px] font-bold" style={{ color: 'var(--gold)' }}>
              {auditFx.checkedSeats.map((id) => `${id + 1}号`).join('、')} 之中有{' '}
              <span style={{ color: 'var(--accent)' }}>{auditFx.aiCount}</span> 个 AI
            </div>
          </div>
        </div>
      )}

      {banner && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 z-[97] pointer-events-none">
          <div key={banner} className="resolve-banner panel px-5 py-3 text-center font-bold text-lg">
            {banners.map((line, index) => <div key={index}>{line}</div>)}
          </div>
        </div>
      )}
    </>
  )
}
