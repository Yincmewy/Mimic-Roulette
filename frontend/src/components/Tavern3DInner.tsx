import { useEffect, useRef } from 'react'
import { useGame } from '../store'
import { TavernScene } from '../three/TavernScene'

/** 3D 场景桥接：store 状态 → TavernScene，FX 事件 → 场景动效 */
export default function Tavern3DInner() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<TavernScene | null>(null)

  const snapshot = useGame((s) => s.snapshot)
  const mySeatId = useGame((s) => s.mySeatId)
  const role = useGame((s) => s.role)
  const redFlash = useGame((s) => s.fx.redFlash)
  const accuse = useGame((s) => s.fx.accuse)

  // 挂载/卸载
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const scene = new TavernScene(canvas)
    sceneRef.current = scene
    scene.start()
    const onResize = () => scene.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      scene.dispose()
      sceneRef.current = null
    }
  }, [])

  // 状态 → 场景
  useEffect(() => {
    if (snapshot) sceneRef.current?.setView(snapshot, mySeatId ?? -1, role === 'screen')
  }, [snapshot, mySeatId, role])

  // 毒酒红光
  useEffect(() => {
    if (redFlash) sceneRef.current?.poisonFlash()
  }, [redFlash])

  // 拍桌 → 镜头怼向目标座位
  useEffect(() => {
    if (accuse) sceneRef.current?.focusSeat(accuse.targetSeat)
  }, [accuse])

  // 结算 → 镜头拉远
  useEffect(() => {
    if (snapshot?.state === 'GAME_OVER') sceneRef.current?.gameOver()
  }, [snapshot?.state])

  return <canvas ref={canvasRef} className="w-full h-full block" />
}
