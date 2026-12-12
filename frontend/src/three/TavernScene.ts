// ── 程序化 3D 酒馆场景（"几猫"式：全部几何/材质代码实时生成，零素材文件）─────
// 低模 + 无实时阴影 + 自发光霓虹，移动端可跑。
// 数据接入：setSnapshot 驱动酒杯/座位/AI 标记；FX：毒酒红光、拍桌镜头怼脸、洗牌旋转。
import * as THREE from 'three'
import type { DrinkResult, Snapshot } from '../types'

const C_BG = 0x12060d
const C_RED = 0xff2e63
const C_PURPLE = 0xb388ff
const C_GOLD = 0xffd166
const C_GREEN = 0x7ef0b0
const C_PANEL = 0x2a1220

const CUP_COUNT = 6
const CUP_RADIUS = 1.5

interface SeatVis {
  group: THREE.Group
  body: THREE.Group
  matBody: THREE.MeshStandardMaterial
  matHead: THREE.MeshStandardMaterial
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>
  baseGlow: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>
}

export class TavernScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private clock = new THREE.Clock()
  private raf = 0
  private disposed = false

  private cups: { group: THREE.Group; glow: THREE.MeshStandardMaterial; glass: THREE.Mesh }[] = []
  private seats: SeatVis[] = []
  private roulette = new THREE.Group()
  private bartender = new THREE.Group()
  private redLight: THREE.PointLight
  private poisonLight: THREE.PointLight
  private spinSpeed = 0.25
  private spinTarget = 0.25

  private camAngle = 0
  private camPos = new THREE.Vector3(0, 4.4, 7.2)
  private camLook = new THREE.Vector3(0, 1.05, 0)
  private targetPos = new THREE.Vector3(0, 4.4, 7.2)
  private targetLook = new THREE.Vector3(0, 1.05, 0)
  private focusTimer = 0

  private snapshot: Snapshot | null = null
  private mySeatId = -1
  private isScreen = false

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(C_BG)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 60)
    this.camera.position.copy(this.camPos)

    this.scene.fog = new THREE.Fog(C_BG, 9, 26)

    // 灯光：氛围 + 两盏霓虹点光 + 毒酒爆闪灯
    this.scene.add(new THREE.HemisphereLight(0x3a2030, 0x0d0609, 0.9))
    const key = new THREE.PointLight(C_PURPLE, 30, 14, 2)
    key.position.set(-3.5, 3.4, 2)
    this.scene.add(key)
    this.redLight = new THREE.PointLight(C_RED, 22, 13, 2)
    this.redLight.position.set(3.4, 3.0, -1.5)
    this.scene.add(this.redLight)
    this.poisonLight = new THREE.PointLight(C_RED, 0, 9, 2)
    this.poisonLight.position.set(0, 2.2, 0)
    this.scene.add(this.poisonLight)

    this.buildRoom()
    this.buildTable()
    this.buildSeats()
    this.buildBartender()
    this.resize()
  }

  // ── 场景构建（纯代码几何）────────────────────────────────────────────────
  private buildRoom() {
    // 地面
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(11, 48),
      new THREE.MeshStandardMaterial({ color: 0x1a0c14, roughness: 0.9 }),
    )
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -0.02
    this.scene.add(floor)
    // 地板霓虹环
    const glowRing = new THREE.Mesh(
      new THREE.RingGeometry(5.6, 5.72, 64),
      new THREE.MeshBasicMaterial({ color: C_RED, transparent: true, opacity: 0.5 }),
    )
    glowRing.rotation.x = -Math.PI / 2
    glowRing.position.y = 0.01
    this.scene.add(glowRing)
    // 四周霓虹柱
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const col = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 4.6, 0.14),
        new THREE.MeshStandardMaterial({
          color: 0x1a0a14,
          emissive: i % 2 ? C_RED : C_PURPLE,
          emissiveIntensity: 0.9,
        }),
      )
      col.position.set(Math.cos(a) * 8.2, 2.3, Math.sin(a) * 8.2)
      this.scene.add(col)
    }
  }

  private buildTable() {
    const table = new THREE.Group()
    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(2.15, 2.3, 0.2, 36),
      new THREE.MeshStandardMaterial({ color: C_PANEL, roughness: 0.8, metalness: 0.15 }),
    )
    top.position.y = 1.05
    table.add(top)
    // 桌面霓虹收边
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(2.23, 0.045, 8, 48),
      new THREE.MeshBasicMaterial({ color: C_RED }),
    )
    rim.rotation.x = Math.PI / 2
    rim.position.y = 1.13
    table.add(rim)
    // 桌柱
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.34, 0.5, 0.95, 20),
      new THREE.MeshStandardMaterial({ color: 0x1d0d16, roughness: 0.85 }),
    )
    pedestal.position.y = 0.52
    table.add(pedestal)
    this.scene.add(table)

    // 轮盘（6 杯位 + 发光槽），整体缓慢旋转
    this.roulette.position.y = 1.2
    for (let i = 0; i < CUP_COUNT; i++) {
      const a = (i / CUP_COUNT) * Math.PI * 2
      const slot = new THREE.Mesh(
        new THREE.CircleGeometry(0.3, 20),
        new THREE.MeshBasicMaterial({ color: C_RED, transparent: true, opacity: 0.25 }),
      )
      slot.rotation.x = -Math.PI / 2
      slot.position.set(Math.cos(a) * CUP_RADIUS, 0.01, Math.sin(a) * CUP_RADIUS)
      this.roulette.add(slot)

      const glass = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.12, 0.3, 16),
        new THREE.MeshStandardMaterial({
          color: 0x9ab8c8,
          roughness: 0.15,
          metalness: 0.05,
          transparent: true,
          opacity: 0.55,
        }),
      )
      glass.position.set(Math.cos(a) * CUP_RADIUS, 0.17, Math.sin(a) * CUP_RADIUS)
      const glowMat = new THREE.MeshStandardMaterial({
        color: C_GOLD,
        emissive: C_GOLD,
        emissiveIntensity: 0.7,
      })
      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), glowMat)
      glow.position.set(0, -0.02, 0)
      glass.add(glow)
      const g = new THREE.Group()
      g.position.copy(glass.position)
      glass.position.set(0, 0, 0)
      g.add(glass)
      this.roulette.add(g)
      this.cups.push({ group: g, glow: glowMat, glass })
    }
    this.scene.add(this.roulette)
  }

  private buildSeats() {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      const group = new THREE.Group()
      group.position.set(Math.cos(a) * 3.4, 0, Math.sin(a) * 3.4)
      group.rotation.y = -a + Math.PI

      const matBody = new THREE.MeshStandardMaterial({ color: 0x5a2a44, roughness: 0.7 })
      const matHead = new THREE.MeshStandardMaterial({ color: 0xd8a48f, roughness: 0.6 })
      const body = new THREE.Group()
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.55, 6, 12), matBody)
      torso.position.y = 0.72
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 16, 12), matHead)
      head.position.y = 1.35
      body.add(torso, head)
      group.add(body)

      // 底座发光环（当前回合高亮用）
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.5, 0.035, 8, 24),
        new THREE.MeshBasicMaterial({ color: C_GOLD, transparent: true, opacity: 0 }),
      )
      ring.rotation.x = Math.PI / 2
      ring.position.y = 0.04
      group.add(ring)

      // AI 红圈标记（仅大屏）
      const baseGlow = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.03, 8, 24),
        new THREE.MeshBasicMaterial({ color: C_RED, transparent: true, opacity: 0 }),
      )
      baseGlow.rotation.x = Math.PI / 2
      baseGlow.position.y = 0.03
      group.add(baseGlow)

      this.scene.add(group)
      this.seats.push({ group, body, matBody, matHead, ring, baseGlow })
    }
  }

  private buildBartender() {
    const b = this.bartender
    const matSuit = new THREE.MeshStandardMaterial({ color: 0x1a0d18, roughness: 0.6, metalness: 0.3 })
    const matSkin = new THREE.MeshStandardMaterial({ color: 0xd8a48f, roughness: 0.6 })
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.75, 6, 14), matSuit)
    torso.position.y = 1.15
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 14), matSkin)
    head.position.y = 2.05
    const visor = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.045, 8, 24),
      new THREE.MeshBasicMaterial({ color: C_GOLD }),
    )
    visor.position.y = 2.05
    visor.rotation.x = Math.PI / 2
    // 领结
    const bow = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.12, 0.1),
      new THREE.MeshBasicMaterial({ color: C_RED }),
    )
    bow.position.set(0, 1.62, 0.3)
    b.add(torso, head, visor, bow)
    b.position.set(0, 0, -2.9)
    this.scene.add(b)
  }

  // ── 状态接入 ─────────────────────────────────────────────────────────────
  setView(snapshot: Snapshot | null, mySeatId: number, isScreen: boolean) {
    this.snapshot = snapshot
    this.mySeatId = mySeatId
    this.isScreen = isScreen
    this.applySnapshot()
  }

  private applySnapshot() {
    const s = this.snapshot
    if (!s) return
    const queue = this.isScreen ? s.godView?.drinksQueue : undefined

    // 酒杯：剩余可见；大屏按透视着色，玩家只看剪影
    this.cups.forEach((cup, i) => {
      const offset = i - (s.drinks.total - s.drinks.remaining)
      const drunk = offset < 0
      cup.group.visible = !drunk
      if (!drunk && queue && offset < queue.length) {
        const kind: DrinkResult = queue[offset]
        cup.glow.color.set(kind === 'poison' ? C_RED : C_GREEN)
        cup.glow.emissive.set(kind === 'poison' ? C_RED : C_GREEN)
      } else {
        cup.glow.color.set(C_GOLD)
        cup.glow.emissive.set(C_GOLD)
      }
      // 当前杯微悬浮
      const isCurrent = offset === 0
      cup.group.position.y = isCurrent ? 0.06 : 0
      cup.group.scale.setScalar(isCurrent ? 1.18 : 1)
    })

    // 座位
    this.seats.forEach((vis, i) => {
      const seat = s.seats[i]
      if (!seat) return
      const isTurn = s.state === 'PLAYER_TURN' && s.currentTurnSeat === i
      vis.ring.material.opacity = isTurn ? 0.9 : 0
      vis.matBody.emissive.set(isTurn ? C_RED : 0x000000)
      vis.matBody.emissiveIntensity = isTurn ? 0.5 : 0
      if (!seat.alive) {
        vis.body.rotation.z = Math.PI / 2
        vis.body.position.y = -0.25
        vis.matBody.color.set(0x332430)
        vis.matHead.color.set(0x55404c)
      } else {
        vis.body.rotation.z = 0
        vis.body.position.y = 0
        vis.matBody.color.set(i === this.mySeatId ? 0x8a4a6a : 0x5a2a44)
        vis.matHead.color.set(0xd8a48f)
      }
      // AI 标记 / 手铐
      const isAI = this.isScreen && s.godView?.camps[String(i)] === 'ai'
      vis.baseGlow.material.opacity = isAI && seat.alive ? 0.85 : 0
    })

    // 轮盘转速：洗牌快转 → 行动慢转
    this.spinTarget = s.state === 'ROUND_INTRO' ? 2.6 : 0.22
  }

  // ── FX 触发 ──────────────────────────────────────────────────────────────
  poisonFlash() {
    this.poisonLight.intensity = 55
  }

  focusSeat(seatId: number) {
    const vis = this.seats[seatId]
    if (!vis) return
    const p = vis.group.position
    this.targetPos.set(p.x * 0.55, 1.6, p.z * 0.55 + 2.4)
    this.targetLook.set(p.x * 0.7, 1.0, p.z * 0.7)
    this.focusTimer = 4.2
  }

  gameOver() {
    this.targetPos.set(0, 6.2, 8.8)
    this.targetLook.set(0, 1.0, 0)
    this.spinTarget = 0.35
  }

  // ── 循环 ─────────────────────────────────────────────────────────────────
  start() {
    const loop = () => {
      if (this.disposed) return
      const dt = Math.min(this.clock.getDelta(), 0.05)
      const t = this.clock.elapsedTime

      // 相机：默认环绕 + 聚焦回落
      if (this.focusTimer > 0) {
        this.focusTimer -= dt
      } else {
        this.camAngle += dt * 0.12
        this.targetPos.set(Math.sin(this.camAngle) * 7.2, 4.4, Math.cos(this.camAngle) * 7.2)
        this.targetLook.set(0, 1.05, 0)
      }
      this.camPos.lerp(this.targetPos, Math.min(1, dt * 2.2))
      this.camLook.lerp(this.targetLook, Math.min(1, dt * 2.2))
      this.camera.position.copy(this.camPos)
      this.camera.lookAt(this.camLook)

      // 轮盘 + 酒杯浮动
      this.roulette.rotation.y += dt * this.spinSpeed
      this.cups.forEach((cup, i) => {
        if (cup.group.visible) cup.glass.position.y = Math.sin(t * 2.2 + i) * 0.015
      })

      // 荷官呼吸
      this.bartender.position.y = Math.sin(t * 1.6) * 0.04
      this.bartender.scale.setScalar(1 + Math.sin(t * 1.6) * 0.008)

      // 霓虹轻微闪烁
      this.redLight.intensity = 22 + Math.sin(t * 7.3) * 2.5
      // 毒酒爆闪衰减
      this.poisonLight.intensity = Math.max(0, this.poisonLight.intensity - dt * 40)

      this.renderer.render(this.scene, this.camera)
      this.raf = requestAnimationFrame(loop)
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop() {
    cancelAnimationFrame(this.raf)
  }

  resize() {
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  dispose() {
    this.disposed = true
    this.stop()
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
      else if (mat) mat.dispose()
    })
    this.renderer.dispose()
  }
}
