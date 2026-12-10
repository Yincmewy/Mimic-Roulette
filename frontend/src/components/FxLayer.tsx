import { useEffect, useRef, useState } from 'react'
import { useGame } from '../store'
import { A } from '../assets'

/** 全局特效层：像素素材包 vignette/scanlines 常驻；毒闪/揭穿故障/拍桌冻结用非循环 webp 动画 */
export default function FxLayer() {
  const redFlash = useGame((s) => s.fx.redFlash)
  const glitch = useGame((s) => s.fx.glitch)
  const accuse = useGame((s) => s.fx.accuse)
  const banner = useGame((s) => s.fx.banner)
  const clearAccuse = useGame((s) => s.clearAccuse)
  const clearBanner = useGame((s) => s.clearBanner)

  const [showPoison, setShowPoison] = useState(false)
  const [showReveal, setShowReveal] = useState(false)
  const [showBanner, setShowBanner] = useState(false)
  const bannerTimer = useRef<number | null>(null)

  // 毒酒：0.83s 动画
  useEffect(() => {
    if (!redFlash) return
    setShowPoison(true)
    const t = window.setTimeout(() => setShowPoison(false), 900)
    return () => clearTimeout(t)
  }, [redFlash])

  // 揭穿 AI：1.5s 故障动画
  useEffect(() => {
    if (!glitch) return
    setShowReveal(true)
    const t = window.setTimeout(() => setShowReveal(false), 1600)
    return () => clearTimeout(t)
  }, [glitch])

  // 结算播报
  useEffect(() => {
    if (!banner) return
    setShowBanner(true)
    if (bannerTimer.current) clearTimeout(bannerTimer.current)
    bannerTimer.current = window.setTimeout(() => {
      setShowBanner(false)
      clearBanner()
    }, 2400)
  }, [banner, clearBanner])

  // 拍桌冻结 4s 后清除
  useEffect(() => {
    if (!accuse) return
    const t = window.setTimeout(clearAccuse, 4200)
    return () => clearTimeout(t)
  }, [accuse, clearAccuse])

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
      {showPoison && (
        <img
          key={`poison-${redFlash}`}
          src={A.fxPoison}
          alt=""
          className="fixed inset-0 w-full h-full object-cover pointer-events-none z-[95]"
        />
      )}

      {/* 揭穿 AI 故障 */}
      {showReveal && (
        <img
          key={`reveal-${glitch}`}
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
              <div className="text-3xl mb-2">{accuse.success ? '🤖💥' : '😱'}</div>
              <div className="neon-flicker text-2xl font-bold" style={{ color: 'var(--accent)' }}>
                {accuse.success ? '揭 穿 成 功' : '冤 枉 真 人'}
              </div>
            </div>
          </div>
        </>
      )}

      {showBanner && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 z-[97] pointer-events-none">
          <div className="resolve-banner panel px-5 py-3 text-center font-bold text-lg">
            {banner}
          </div>
        </div>
      )}
    </>
  )
}
