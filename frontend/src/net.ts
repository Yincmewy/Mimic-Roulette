// ── 传输层 ──────────────────────────────────────────────────────────────────
// MockTransport：本地完整状态机（协议 v1.0 全部事件），并通过 BroadcastChannel
//               在多个浏览器标签页之间同步 —— 大屏 tab 当房主，玩家 tab 转发动作、
//               接收广播，快照按各 tab 自己的视角裁剪（player 只见 you，screen 见 godView）。
// RawWSTransport：联调 Spring Boot 原生 WebSocket（token/reqId/seq/ping/关闭码/退避重连）。
import { mockRegistry } from './api'
import type {
  AccuseResultPayload,
  AccuseStartedPayload,
  ActionResultPayload,
  AiThoughtPayload,
  ChatBroadcastPayload,
  ChatEntry,
  ClientEnvelope,
  ClientEvent,
  DrinkResult,
  ErrorCode,
  GameOverPayload,
  GameState,
  ItemType,
  ItemUsedPayload,
  PeekResultPayload,
  RoundStartedPayload,
  SeatPresencePayload,
  SeatPublic,
  ServerEnvelope,
  Snapshot,
  StateChangedPayload,
  TurnStartedPayload,
  TypingChangedPayload,
  YouInfo,
} from './types'

export interface Handlers {
  onSnapshot: (s: Snapshot) => void
  onStateChanged: (p: StateChangedPayload) => void
  onRoundStarted: (p: RoundStartedPayload) => void
  onTurnStarted: (p: TurnStartedPayload) => void
  onItemUsed: (p: ItemUsedPayload) => void
  onPeekResult: (p: PeekResultPayload) => void
  onActionResult: (p: ActionResultPayload) => void
  onAccuseStarted: (p: AccuseStartedPayload) => void
  onAccuseResult: (p: AccuseResultPayload) => void
  onChatBroadcast: (p: ChatBroadcastPayload) => void
  onTypingChanged: (p: TypingChangedPayload) => void
  onAiThought: (p: AiThoughtPayload) => void
  onSeatPresence: (p: SeatPresencePayload) => void
  onGameOver: (p: GameOverPayload) => void
  onError: (code: ErrorCode, message: string) => void
  onServerTime: (serverTime: number) => void
  /** WS 关闭（协议 3.3 关闭码：4001 无效 / 4002 顶号 / 4003 解散 / 其他网络异常） */
  onClose: (code: number) => void
}

export interface Transport {
  connect(roomId: string, token: string): void
  send(ev: ClientEvent): void
  setHandlers(h: Handlers): void
  close(): void
}

// ── 常量（协议 4.1）────────────────────────────────────────────────────────
const TURN_MS = 25000
const INTRO_MS = 3000
const RESOLVE_MS = 3000
const FREEZE_MS = 4000
const CUPS = 6
const SAFE = 4
const POISON = 2
const MAX_HP = 3

const HUMAN_NAMES = ['熬夜冠军', '不加冰', '格瓦斯刺客', '清醒路人']
const AI_NAMES = ['夜猫子', '微醺之魂', '伪装路人', '假面酒客']
const AI_LINES = [
  '这杯我闻着没问题，信我',
  '别演我，刚看过是安全的',
  '谁上一轮给我敬毒酒，我记着呢',
  '哥们怎么不说话了，心虚了？',
  '我赌下一杯是果酒',
  '离谱，把毒酒留到最后是吧',
]
const HUMAN_LINES = [
  '我反正坚定的果酒派',
  '谁用调包了？坦白从宽',
  '这轮配比有点阴间',
  '我什么都没干，别看我',
  '笑死，2号急了',
  '先喝为敬是不可能的',
]
const AI_INNER = [
  '下一杯是毒酒，得骗个倒霉蛋喝掉',
  '我偷看到了，但偏说反话',
  '这轮装老实人，下一轮再动手',
  '他们开始怀疑我了，转移火力',
  '手铐要用在威胁最大的人身上',
  '再熬两轮，真人就全倒了',
]

interface SeatSim {
  seatId: number
  nickname: string
  hp: number
  alive: boolean
  items: ItemType[]
  isTyping: boolean
  isAI: boolean
  isUser: boolean
  isRemoteHuman: boolean
  handcuffed: boolean
  accuseUsed: boolean
  revealed: 'human' | 'ai' | null
}

/** 房间裸状态：跨 tab 广播用，各 tab 按自己的视角裁剪成 Snapshot */
interface RawState {
  phase: GameState
  deadline: number
  round: number
  turnSeat: number
  total: number
  remainingDrinks: DrinkResult[]
  safeLeft: number
  poisonLeft: number
  doubled: boolean
  seats: SeatSim[]
  recentChats: ChatEntry[]
  aiThoughts: AiThoughtPayload[]
}

type ChannelMsg =
  | { type: 'hello'; role: 'player' | 'screen'; seatId: number; nickname: string }
  | { type: 'client'; event: ClientEvent; seatId: number }
  | { type: 'server'; env: ServerEnvelope; targetSeat?: number }
  | { type: 'state'; raw: RawState; serverTime: number }

/** 主机租约（localStorage）：{uid, role, ts}，screen 永远抢权，玩家仅在过期时上位 */
interface HostLease {
  uid: string
  role: 'player' | 'screen'
  ts: number
}
const LEASE_TTL = 3000
const LEASE_BEAT = 2000

// ────────────────────────────────────────────────────────────────────────────
// MockTransport
// ────────────────────────────────────────────────────────────────────────────
export class MockTransport implements Transport {
  private h: Handlers | null = null
  private roomId = ''
  private role: 'player' | 'screen' = 'screen'
  private userSeat = -1
  private actingSeat = -1
  private seq = 0
  private reqSeq = 0
  private seats: SeatSim[] = []
  private phase: GameState = 'LOBBY'
  private round = 0
  private turnSeat = 0
  private deadline = 0
  private remainingDrinks: DrinkResult[] = []
  private total = CUPS
  private safeLeft = SAFE
  private poisonLeft = POISON
  private doubled = false
  private extraTurn = false
  private winner: 'human' | 'ai' | null = null
  private endReason: GameOverPayload['reason'] = 'all_ai_eliminated'
  private recentChats: ChatEntry[] = []
  private aiThoughts: AiThoughtPayload[] = []
  private highlights: GameOverPayload['highlights'] = []
  private userKnowledge: { round: number; cupOffset: number; result: DrinkResult; via: string }[] = []
  private timers: number[] = []
  private tickTimer: number | null = null
  private lastChatAt = new Map<number, number>()
  private turnRemainingOnFreeze = 0
  // 跨标签页
  private channel: BroadcastChannel | null = null
  private isHost = false
  private electionResolved = false
  private pending: ClientEvent[] = []
  private remoteSeats = new Set<number>()
  private hostUid = Math.random().toString(36).slice(2)
  private leaseTimer: number | null = null

  setHandlers(h: Handlers) {
    this.h = h
  }

  close() {
    this.clearTimers()
    this.stopTick()
    if (this.leaseTimer !== null) clearInterval(this.leaseTimer)
    this.channel?.close()
  }

  connect(roomId: string, token: string) {
    this.roomId = roomId
    this.role = token.startsWith('s_') ? 'screen' : 'player'
    this.userSeat = this.role === 'player' ? Number(token.split('_').pop() ?? 0) : -1
    const reg = mockRegistry[roomId]
    this.planSeats(reg?.aiCount ?? 1)
    this.phase = 'LOBBY'
    this.round = 0
    this.winner = null
    this.recentChats = []
    this.aiThoughts = []
    this.highlights = []
    this.userKnowledge = []
    this.seq = 0
    this.pending = []
    // 确定性主机选举：localStorage 租约（同步读，零竞态）
    this.setupLease()
    this.openChannel()
    if (this.isHost) this.startLocalGame()
  }

  /** 本 tab 成为对局权威：初始快照 + 欢迎语 + 闲聊定时 */
  private startLocalGame() {
    this.emitSnapshot()
    this.emitChat({ seatId: -1, content: '欢迎光临拟态酒馆。扫码入座，赌命开始。', ts: Date.now() })
    this.schedule(() => this.mockBanter(), 6000)
  }

  // ── 座位规划：真人（本 tab + 远端已入座）优先低位，AI 占高位 ─────────────
  private planSeats(aiCount: number) {
    const claimed = new Set<number>()
    if (this.userSeat >= 0) claimed.add(this.userSeat)
    for (const s of this.remoteSeats) claimed.add(s)
    const seatOfUser = this.userSeat
    this.seats = [0, 1, 2, 3].map((i) => {
      const isAI = !claimed.has(i) && i >= 4 - aiCount
      return {
        seatId: i,
        nickname: claimed.has(i) ? '我' : isAI ? AI_NAMES[i] : HUMAN_NAMES[i],
        hp: MAX_HP,
        alive: true,
        items: [],
        isTyping: false,
        isAI,
        isUser: i === seatOfUser,
        isRemoteHuman: false,
        handcuffed: false,
        accuseUsed: false,
        revealed: null,
      }
    })
  }

  // ── 跨标签页（确定性租约选举）────────────────────────────────────────────
  private leaseKey() {
    return `mimic:host:${this.roomId}`
  }

  private readLease(): HostLease | null {
    try {
      const raw = localStorage.getItem(this.leaseKey())
      return raw ? (JSON.parse(raw) as HostLease) : null
    } catch {
      return null
    }
  }

  private writeLease() {
    try {
      localStorage.setItem(this.leaseKey(), JSON.stringify({ uid: this.hostUid, role: this.role, ts: Date.now() } satisfies HostLease))
    } catch {
      /* 存储不可用则退化为单 tab */
    }
  }

  private setupLease() {
    const lease = this.readLease()
    if (this.role === 'screen') {
      // 大屏是权威：永远抢权并写入租约
      this.isHost = true
      this.writeLease()
    } else if (!lease || Date.now() - lease.ts > LEASE_TTL) {
      // 无主 / 租约过期（上个 host 已关闭）→ 玩家上位（单人测试场景）
      this.isHost = true
      this.writeLease()
    } else {
      // 租约新鲜（screen 或玩家 host 存活）→ 当 client
      this.isHost = false
    }
    this.electionResolved = true
    // 心跳：host 续约；client 检测租约变化（大屏接管 / host 死亡）
    this.leaseTimer = window.setInterval(() => this.checkLease(), LEASE_BEAT)
  }

  private checkLease() {
    if (this.role === 'screen') {
      this.writeLease() // screen 持续压制并续约
      return
    }
    const lease = this.readLease()
    if (this.isHost) {
      if (!lease || lease.uid !== this.hostUid) {
        // 大屏写入新租约接管：玩家临时 host 让位，退回纯客户端
        this.isHost = false
        this.clearTimers()
        this.stopTick()
      } else {
        this.writeLease() // 续约
      }
    } else if (!lease || Date.now() - lease.ts > LEASE_TTL) {
      // host（大屏或玩家 host）死亡：上位接管
      this.isHost = true
      this.writeLease()
      this.startLocalGame()
      this.flushPending()
    }
  }

  private openChannel() {
    try {
      this.channel = new BroadcastChannel(`mimic-mock-${this.roomId}`)
      this.channel.onmessage = (e) => this.onChannelMsg(e.data as ChannelMsg)
      if (this.role === 'player') {
        // 向 host 报到：注册座位与昵称（host 用 applyRemoteJoin 处理）
        const reg = mockRegistry[this.roomId]
        const myName = reg?.names?.[this.userSeat] ?? '我'
        this.channel.postMessage({
          type: 'hello',
          role: 'player',
          seatId: this.userSeat,
          nickname: myName,
        } satisfies ChannelMsg)
      }
    } catch {
      this.channel = null
      this.isHost = true // 不支持 BroadcastChannel 的环境退化为单 tab 本地运行
    }
  }

  private onChannelMsg(m: ChannelMsg) {
    switch (m.type) {
      case 'hello': {
        if (this.isHost) this.applyRemoteJoin(m)
        break
      }
      case 'client': {
        if (this.isHost) {
          this.actingSeat = m.seatId
          const ok = this.handle(m.event)
          if (!ok) this.emitError(`c-${++this.reqSeq}`, this.rejectCode(m.event))
          this.actingSeat = -1
        }
        break
      }
      case 'server': {
        if (!this.isHost) {
          if (m.targetSeat != null && m.targetSeat !== this.userSeat) break
          this.dispatch(m.env)
        }
        break
      }
      case 'state': {
        if (!this.isHost) {
          const snap = this.buildView(m.raw, m.serverTime)
          this.h?.onServerTime(m.serverTime)
          this.h?.onSnapshot(snap)
        }
        break
      }
      default:
        break
    }
  }

  private flushPending() {
    const q = this.pending
    this.pending = []
    for (const ev of q) {
      if (this.isHost) {
        this.actingSeat = this.userSeat
        const ok = this.handle(ev)
        if (ok) this.emitAck(`c-${++this.reqSeq}`)
        else this.emitError(`c-${++this.reqSeq}`, this.rejectCode(ev))
        this.actingSeat = -1
      } else if (this.channel) {
        this.channel.postMessage({ type: 'client', event: ev, seatId: this.userSeat } satisfies ChannelMsg)
      }
    }
  }

  private applyRemoteJoin(m: { seatId: number; nickname: string; role: 'player' | 'screen' }) {
    if (m.role !== 'player') return
    if (this.phase !== 'LOBBY') return // 开局后不接纳（GAME_ALREADY_STARTED）
    if (m.seatId < 0 || m.seatId > 3) return
    this.remoteSeats.add(m.seatId)
    const reg = mockRegistry[this.roomId]
    this.planSeats(reg?.aiCount ?? 1)
    const s = this.seats[m.seatId]
    if (s) {
      s.nickname = m.nickname
      s.isRemoteHuman = true
      s.isUser = false
    }
    this.emitSnapshot()
  }

  // ── 动作分发 ─────────────────────────────────────────────────────────────
  send(ev: ClientEvent) {
    if (this.isHost || !this.channel) {
      this.actingSeat = this.userSeat
      const ok = this.handle(ev)
      if (ok) this.emitAck(`c-${++this.reqSeq}`)
      else this.emitError(`c-${++this.reqSeq}`, this.rejectCode(ev))
      this.actingSeat = -1
    } else if (this.electionResolved) {
      this.channel.postMessage({ type: 'client', event: ev, seatId: this.userSeat } satisfies ChannelMsg)
    } else {
      // 选举未决：排队，等 host-alive 或自立后再发
      this.pending.push(ev)
    }
  }

  private handle(ev: ClientEvent): boolean {
    const seat = this.actingSeat
    switch (ev.event) {
      case 'host_config':
        if (this.role !== 'screen' || this.phase !== 'LOBBY') return false
        mockRegistry[this.roomId].aiCount = Math.max(1, Math.min(2, ev.payload.aiCount))
        this.planSeats(mockRegistry[this.roomId].aiCount)
        this.emitSnapshot()
        return true
      case 'host_start':
        if (this.role !== 'screen' || this.phase !== 'LOBBY') return false
        this.startGame()
        return true
      case 'chat_message': {
        const content = String(ev.payload.content ?? '').trim().slice(0, 40)
        if (!content) return false
        const sender = this.seats[seat]
        if (!sender?.alive) return false                       // 死者禁言（P0）
        const now = Date.now()
        if (now - (this.lastChatAt.get(seat) ?? 0) < 1500) return false   // 1 条/1.5s
        this.lastChatAt.set(seat, now)
        this.emitChat({ seatId: seat, content, ts: now })
        this.schedule(() => this.mockBanter(), 1200 + Math.random() * 2000)
        return true
      }
      case 'player_action': {
        if (this.phase !== 'PLAYER_TURN' || this.turnSeat !== seat) return false
        if (ev.payload.action === 'TOAST_OTHER') {
          const t = this.seats[ev.payload.targetSeat ?? -1]
          if (!t || !t.alive || t.seatId === seat) return false
        }
        this.stopTick()
        this.resolve(ev.payload.action, ev.payload.targetSeat ?? null, seat, false)
        return true
      }
      case 'use_item':
        return this.useItem(ev.payload.itemType, ev.payload.targetSeat, ev.payload.swapIndex)
      case 'accuse_ai':
        return this.accuse(ev.payload.targetSeat)
      case 'typing':
        this.emitTyping(seat, ev.payload.typing)
        return true
      case 'sync_request':
        this.emitSnapshot()
        return true
      case 'ping':
        // 协议 3.2：服务端回 pong
        this.dispatch({ event: 'pong', payload: {}, serverTime: Date.now() })
        return true
      default:
        return false
    }
  }

  private rejectCode(ev: ClientEvent): ErrorCode {
    if (ev.event === 'player_action' || ev.event === 'use_item') {
      return this.phase === 'PLAYER_TURN' && this.turnSeat === this.actingSeat ? 'INVALID_TARGET' : 'NOT_YOUR_TURN'
    }
    if (ev.event === 'accuse_ai') {
      if (this.phase !== 'PLAYER_TURN') return 'INVALID_STATE'
      const actor = this.seats[this.actingSeat]
      return actor?.accuseUsed ? 'ACCUSE_USED' : 'INVALID_TARGET'
    }
    if (ev.event === 'chat_message') {
      return this.seats[this.actingSeat]?.alive ? 'RATE_LIMITED' : 'FORBIDDEN'
    }
    if (ev.event === 'host_config' || ev.event === 'host_start') return 'FORBIDDEN'
    return 'BAD_REQUEST'
  }

  // ── 开局与轮转 ──────────────────────────────────────────────────────────
  private startGame() {
    mockRegistry[this.roomId].started = true
    this.round = 0
    this.winner = null
    for (const s of this.seats) {
      s.alive = true
      s.hp = MAX_HP
      s.items = []
      s.handcuffed = false
      s.accuseUsed = false
      s.revealed = null
    }
    this.beginRound()
  }

  private beginRound() {
    this.round++
    this.remainingDrinks = this.shuffle<DrinkResult>([
      ...Array(SAFE).fill('safe'),
      ...Array(POISON).fill('poison'),
    ])
    this.total = CUPS
    this.safeLeft = SAFE
    this.poisonLeft = POISON
    this.doubled = false
    const dealt: Record<string, number> = {}
    for (const s of this.seats) {
      if (!s.alive) continue
      const n = 1 + Math.floor(Math.random() * 2)
      s.items = []
      for (let k = 0; k < n; k++) s.items.push(this.randItem())
      dealt[String(s.seatId)] = n
    }
    this.phase = 'ROUND_INTRO'
    this.deadline = Date.now() + INTRO_MS
    this.emit({ event: 'round_started', payload: { round: this.round, total: CUPS, safe: SAFE, poison: POISON, dealt } })
    this.emitStateChanged()
    this.emitSnapshot()
    this.schedule(() => {
      if (this.winner) return this.finishGame()
      this.nextTurn(this.seats[this.round % 4]?.alive ? this.round % 4 : this.nextAlive(this.round % 4))
    }, INTRO_MS)
  }

  private nextTurn(seat: number): void {
    if (this.winner) return this.finishGame()
    const s = this.seats[seat]
    if (s?.handcuffed) {
      s.handcuffed = false
      this.emit({ event: 'turn_started', payload: { seatId: seat, deadline: this.deadline, extraTurn: false, skipped: [seat] } })
      return this.nextTurn(this.nextAlive(seat))
    }
    this.turnSeat = seat
    this.deadline = Date.now() + TURN_MS
    this.phase = 'PLAYER_TURN'
    this.emit({ event: 'turn_started', payload: { seatId: seat, deadline: this.deadline, extraTurn: this.extraTurn, skipped: [] } })
    this.emitStateChanged()
    this.emitSnapshot()
    this.startTick()

    if (s.isAI) {
      this.schedule(() => this.emitTyping(seat, true), 700)
      this.schedule(() => {
        this.emitTyping(seat, false)
        this.emitChat({ seatId: seat, content: this.pick(AI_LINES), ts: Date.now() })
        this.emitAiThought(seat, this.pick(AI_INNER))
        this.schedule(() => {
          if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) this.autoAct(seat)
        }, 900)
      }, 1700 + Math.random() * 1300)
    } else if (s.isRemoteHuman) {
      // 远端真人：等对方 tab 通过 channel 发动作；超时强制自饮
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) {
          this.emitChat({ seatId: -1, content: `时间到！${s.nickname} 被强制灌下这一杯`, ts: Date.now() })
          this.stopTick()
          this.resolve('DRINK_SELF', null, seat, true)
        }
      }, TURN_MS)
    } else if (!s.isUser) {
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) this.autoAct(seat)
      }, 3000 + Math.random() * 3000)
      if (Math.random() < 0.35) {
        this.schedule(() => {
          this.emitTyping(seat, true)
          this.schedule(() => {
            this.emitTyping(seat, false)
            this.emitChat({ seatId: seat, content: this.pick(HUMAN_LINES), ts: Date.now() })
          }, 1200)
        }, 1500)
      }
    } else {
      // 本 tab 用户：等待操作；超时强制自饮
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) {
          this.emitChat({ seatId: -1, content: `时间到！${s.nickname} 被强制灌下这一杯`, ts: Date.now() })
          this.stopTick()
          this.resolve('DRINK_SELF', null, seat, true)
        }
      }, TURN_MS)
    }
  }

  private autoAct(seat: number) {
    if (this.phase !== 'PLAYER_TURN' || this.turnSeat !== seat) return
    this.stopTick()
    const s = this.seats[seat]
    const aliveOthers = this.seats.filter((x) => x.alive && x.seatId !== seat)
    const toast = s.isAI ? Math.random() < 0.55 : Math.random() < 0.35
    if (toast && aliveOthers.length) {
      const t = this.pick(aliveOthers)
      this.resolve('TOAST_OTHER', t.seatId, seat, false)
    } else {
      this.resolve('DRINK_SELF', null, seat, false)
    }
  }

  private resolve(action: 'DRINK_SELF' | 'TOAST_OTHER', targetSeat: number | null, actorSeat: number, timeout: boolean) {
    const cup = this.remainingDrinks.shift() ?? 'safe'
    const actor = this.seats[actorSeat]
    const drinker = action === 'TOAST_OTHER' ? this.seats[targetSeat ?? 0] : actor
    // 每喝掉一杯：窥视情报偏移减 1，过期（<0）移除
    this.userKnowledge = this.userKnowledge
      .map((k) => ({ ...k, cupOffset: k.cupOffset - 1 }))
      .filter((k) => k.cupOffset >= 0)
    let damage = 0
    let extra = false
    let drawn = false
    if (cup === 'poison') {
      damage = this.doubled ? 2 : 1
      drinker.hp = Math.max(0, drinker.hp - damage)
      if (drinker.hp === 0) drinker.alive = false
    } else if (action === 'DRINK_SELF') {
      extra = true
      if (actor.items.length < 4) {
        actor.items.push(this.randItem())
        drawn = true
      }
    }
    const doubled = this.doubled
    this.doubled = false
    if (cup === 'safe') this.safeLeft--
    else this.poisonLeft--
    this.phase = 'ACTION_RESOLVE'
    this.deadline = Date.now() + RESOLVE_MS
    this.extraTurn = extra

    if (actor.isAI && cup === 'poison') {
      const said = [...this.recentChats].reverse().find((c) => c.seatId === actorSeat)
      if (said && (said.content.includes('安全') || said.content.includes('果汁') || said.content.includes('没问题') || said.content.includes('果酒'))) {
        this.highlights.push({
          seatId: actorSeat,
          round: this.round,
          publicChat: said.content,
          innerThought: this.aiThoughts.filter((t) => t.seatId === actorSeat).pop()?.text ?? '',
          truth: 'poison',
        })
      }
    }

    this.emit({
      event: 'action_result',
      payload: {
        actorSeat,
        action,
        drinkerSeat: drinker.seatId,
        drinkResult: cup,
        doubled,
        damage,
        hpAfter: drinker.hp,
        eliminated: drinker.hp === 0,
        extraTurn: extra,
        drawnItem: drawn,
        timeout,
      },
    })
    this.emitStateChanged()
    this.emitSnapshot()

    if (this.checkWin()) return this.finishGame()
    this.schedule(() => {
      if (this.winner) return
      if (this.remainingDrinks.length === 0) return this.beginRound()
      this.nextTurn(extra ? actorSeat : this.nextAlive(actorSeat))
    }, RESOLVE_MS)
  }

  private useItem(item: ItemType, targetSeat?: number, swapIndex?: number): boolean {
    const s = this.seats[this.actingSeat]
    if (!s || !s.items.includes(item)) return false
    if (this.phase !== 'PLAYER_TURN' || this.turnSeat !== this.actingSeat) return false
    s.items.splice(s.items.indexOf(item), 1)
    if (item === 'peek') {
      const result = this.remainingDrinks[0] ?? 'safe'
      if (this.actingSeat === this.userSeat) {
        this.userKnowledge = [...this.userKnowledge.filter((k) => k.cupOffset >= 0), { round: this.round, cupOffset: 0, result, via: 'peek' }]
      }
      this.emit({ event: 'item_used', payload: { actorSeat: this.actingSeat, itemType: item } })
      this.emitPrivate({ event: 'peek_result', payload: { cupOffset: 0, result } }, this.actingSeat)
    } else if (item === 'swap') {
      const idx = Math.max(1, Math.min(swapIndex ?? 1, this.remainingDrinks.length - 1))
      if (this.remainingDrinks.length > 1) {
        const t = this.remainingDrinks[0]
        this.remainingDrinks[0] = this.remainingDrinks[idx]
        this.remainingDrinks[idx] = t
      }
      this.emit({ event: 'item_used', payload: { actorSeat: this.actingSeat, itemType: item } })
    } else if (item === 'double') {
      if (this.doubled) {
        s.items.push(item)
        return false
      }
      this.doubled = true
      this.emit({ event: 'item_used', payload: { actorSeat: this.actingSeat, itemType: item } })
    } else if (item === 'handcuff') {
      const t = this.seats[targetSeat ?? -1]
      if (!t || !t.alive || t.seatId === this.actingSeat || t.handcuffed) {
        s.items.push(item)
        return false
      }
      t.handcuffed = true
      this.emit({ event: 'item_used', payload: { actorSeat: this.actingSeat, itemType: item, targetSeat: t.seatId } })
    }
    this.emitSnapshot()
    return true
  }

  private accuse(targetSeat: number): boolean {
    if (this.winner) return false
    if (this.phase !== 'PLAYER_TURN') return false            // 协议 5.7：仅 PLAYER_TURN 可拍
    const actor = this.seats[this.actingSeat]
    const target = this.seats[targetSeat]
    if (!actor?.alive || actor.accuseUsed || !target?.alive || target.seatId === this.actingSeat) return false
    actor.accuseUsed = true
    this.stopTick()
    // 记录被打断回合的剩余倒计时（协议 4.1：结算后恢复，最少补足 5s）
    this.turnRemainingOnFreeze = Math.max(0, this.deadline - Date.now())
    this.phase = 'ACCUSE_FREEZE'
    this.deadline = Date.now() + FREEZE_MS
    this.emit({ event: 'accuse_started', payload: { accuserSeat: this.actingSeat, targetSeat, deadline: this.deadline } })
    this.emitStateChanged()
    this.emitSnapshot()

    this.schedule(() => {
      const success = target.isAI
      if (success) {
        target.alive = false
        target.hp = 0
        target.revealed = 'ai'
        actor.hp = Math.min(MAX_HP, actor.hp + 1)
      } else {
        actor.hp = Math.max(0, actor.hp - 2)
        target.revealed = 'human'
        if (actor.hp === 0) actor.alive = false
      }
      this.emit({
        event: 'accuse_result',
        payload: {
          accuserSeat: this.actingSeat,
          targetSeat,
          success,
          targetCamp: target.isAI ? 'ai' : 'human',
          accuserHpAfter: actor.hp,
          targetEliminated: success,
          accuserEliminated: !actor.alive,
        },
      })
      this.emitSnapshot()
      if (this.checkWin()) return this.finishGame()
      this.schedule(() => {
        if (this.winner) return
        // 回到被打断的回合：恢复剩余倒计时（最少 5s）
        this.phase = 'PLAYER_TURN'
        this.deadline = Date.now() + Math.max(this.turnRemainingOnFreeze, 5000)
        this.emitStateChanged()
        this.emitSnapshot()
        this.startTick()
      }, FREEZE_MS * 0.5)
    }, FREEZE_MS)
    return true
  }

  private checkWin(): boolean {
    const humans = this.seats.filter((s) => s.alive && !s.isAI)
    const ais = this.seats.filter((s) => s.alive && s.isAI)
    if (ais.length === 0) {
      this.winner = 'human'
      this.endReason = 'all_ai_eliminated'
      return true
    }
    if (humans.length === 0) {
      this.winner = 'ai'
      this.endReason = 'all_human_eliminated'
      return true
    }
    return false
  }

  private finishGame() {
    this.stopTick()
    this.clearTimers()
    this.phase = 'GAME_OVER'
    // 游戏结束：全员身份公开（协议 6.2 可见性矩阵）
    for (const s of this.seats) s.revealed = s.isAI ? 'ai' : 'human'
    const seats = this.seats.map((s) => ({
      seatId: s.seatId,
      nickname: s.nickname,
      camp: (s.isAI ? 'ai' : 'human') as 'ai' | 'human',
      alive: s.alive,
      hp: s.hp,
    }))
    if (this.highlights.length === 0) {
      const ai = this.seats.find((s) => s.isAI)
      if (ai) {
        this.highlights.push({
          seatId: ai.seatId,
          round: this.round,
          publicChat: '我是好人，别怀疑我',
          innerThought: '其实我是 AI，一直装到了最后',
          truth: 'poison',
        })
      }
    }
    this.emit({
      event: 'game_over',
      payload: { winner: this.winner ?? 'human', reason: this.endReason, seats, highlights: this.highlights },
    })
    this.emitSnapshot()
  }

  // ── 广播/信封工具（host 会同步到 channel）───────────────────────────────
  private emit(partial: { event: string; payload: any }, withSeq = true) {
    const now = Date.now()
    const env: ServerEnvelope = { event: partial.event, payload: partial.payload, serverTime: now }
    if (withSeq) env.seq = ++this.seq
    this.h?.onServerTime(now)
    this.dispatch(env)
    if (this.isHost) this.channel?.postMessage({ type: 'server', env } satisfies ChannelMsg)
  }

  private emitPrivate(partial: { event: string; payload: any }, targetSeat?: number) {
    const env: ServerEnvelope = { event: partial.event, payload: partial.payload, serverTime: Date.now() }
    this.dispatch(env)
    if (this.isHost) this.channel?.postMessage({ type: 'server', env, targetSeat } satisfies ChannelMsg)
  }

  private dispatch(env: ServerEnvelope) {
    const h = this.h
    if (!h) return
    switch (env.event) {
      case 'room_snapshot': h.onSnapshot(env.payload); break
      case 'state_changed': h.onStateChanged(env.payload); break
      case 'round_started': h.onRoundStarted(env.payload); break
      case 'turn_started': h.onTurnStarted(env.payload); break
      case 'item_used': h.onItemUsed(env.payload); break
      case 'peek_result': h.onPeekResult(env.payload); break
      case 'action_result': h.onActionResult(env.payload); break
      case 'accuse_started': h.onAccuseStarted(env.payload); break
      case 'accuse_result': h.onAccuseResult(env.payload); break
      case 'chat_broadcast': h.onChatBroadcast(env.payload); break
      case 'typing_changed': h.onTypingChanged(env.payload); break
      case 'ai_thought': h.onAiThought(env.payload); break
      case 'seat_presence': h.onSeatPresence(env.payload); break
      case 'game_over': h.onGameOver(env.payload); break
      case 'error': h.onError(env.payload?.code ?? 'BAD_REQUEST', env.payload?.message ?? ''); break
      default: break
    }
  }

  private emitAck(reqId: string) {
    this.dispatch({ event: 'ack', replyTo: reqId, payload: {}, serverTime: Date.now() })
  }

  private emitError(reqId: string, code: ErrorCode) {
    this.dispatch({ event: 'error', replyTo: reqId, payload: { code, message: code }, serverTime: Date.now() })
  }

  private emitStateChanged() {
    this.emit({ event: 'state_changed', payload: { state: this.phase, deadline: this.deadline, currentTurnSeat: this.turnSeat } })
  }

  private rawState(): RawState {
    return {
      phase: this.phase,
      deadline: this.deadline,
      round: this.round,
      turnSeat: this.turnSeat,
      total: this.total,
      remainingDrinks: [...this.remainingDrinks],
      safeLeft: this.safeLeft,
      poisonLeft: this.poisonLeft,
      doubled: this.doubled,
      seats: this.seats.map((s) => ({ ...s, items: [...s.items] })),
      recentChats: [...this.recentChats],
      aiThoughts: [...this.aiThoughts],
    }
  }

  private buildView(raw: RawState, serverTime: number): Snapshot {
    const seats: SeatPublic[] = raw.seats.map((s) => ({
      seatId: s.seatId,
      nickname: s.nickname,
      hp: s.hp,
      maxHp: MAX_HP,
      alive: s.alive,
      connected: true,
      itemCount: s.items.length,
      handcuffed: s.handcuffed,
      accuseUsed: s.accuseUsed,
      isTyping: s.isTyping,
      revealed: s.revealed,
    }))
    const you: YouInfo | undefined =
      this.userSeat >= 0
        ? {
            seatId: this.userSeat,
            items: raw.seats[this.userSeat]?.items ?? [],
            accuseLeft: raw.seats[this.userSeat]?.accuseUsed ? 0 : 1,
            knowledge: this.userKnowledge,
          }
        : undefined
    return {
      roomId: this.roomId,
      state: raw.phase,
      deadline: raw.deadline,
      round: raw.round,
      currentTurnSeat: raw.turnSeat,
      drinks: {
        total: raw.total,
        remaining: raw.remainingDrinks.length,
        safeLeft: raw.safeLeft,
        poisonLeft: raw.poisonLeft,
        currentDoubled: raw.doubled,
      },
      seats,
      recentChats: raw.recentChats.slice(-20),
      you,
      godView:
        this.role === 'screen'
          ? {
              drinksQueue: [...raw.remainingDrinks],
              camps: Object.fromEntries(raw.seats.map((s) => [String(s.seatId), s.isAI ? 'ai' : 'human'])),
              seatItems: Object.fromEntries(raw.seats.map((s) => [String(s.seatId), [...s.items]])),
              aiThoughts: raw.aiThoughts.slice(-6),
            }
          : undefined,
      lastEvent: undefined,
    }
  }

  private emitSnapshot() {
    const now = Date.now()
    const raw = this.rawState()
    const snap = this.buildView(raw, now)
    this.h?.onServerTime(now)
    this.h?.onSnapshot(snap)
    if (this.isHost) this.channel?.postMessage({ type: 'state', raw, serverTime: now } satisfies ChannelMsg)
  }

  private emitChat(entry: ChatEntry) {
    this.recentChats.push(entry)
    this.emit({ event: 'chat_broadcast', payload: entry })
  }

  private emitTyping(seatId: number, typing: boolean) {
    const s = this.seats[seatId]
    if (s) s.isTyping = typing
    this.emitPrivate({ event: 'typing_changed', payload: { seatId, typing } })
    if (typing) {
      this.schedule(() => {
        if (this.seats[seatId]?.isTyping) this.emitTyping(seatId, false)
      }, 3000)
    }
  }

  private emitAiThought(seatId: number, text: string) {
    const t = { seatId, text, ts: Date.now() }
    this.aiThoughts.push(t)
    if (this.role === 'screen') this.emitPrivate({ event: 'ai_thought', payload: t })
  }

  private mockBanter() {
    if (this.winner) return
    const mocks = this.seats.filter((s) => s.alive && (s.isAI || (!s.isUser && !s.isRemoteHuman)))
    if (!mocks.length) return
    const s = this.pick(mocks)
    this.emitTyping(s.seatId, true)
    this.schedule(() => {
      this.emitTyping(s.seatId, false)
      this.emitChat({ seatId: s.seatId, content: this.pick(s.isAI ? AI_LINES : HUMAN_LINES), ts: Date.now() })
      if (s.isAI) this.emitAiThought(s.seatId, this.pick(AI_INNER))
      if (!this.winner) this.schedule(() => this.mockBanter(), 9000 + Math.random() * 8000)
    }, 1000 + Math.random() * 2500)
  }

  private startTick() {
    this.stopTick()
    this.tickTimer = window.setInterval(() => {
      if (this.phase === 'PLAYER_TURN') this.emitSnapshot()
    }, 500)
  }

  private stopTick() {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
  }

  private schedule(fn: () => void, ms: number) {
    this.timers.push(window.setTimeout(fn, ms))
  }

  private clearTimers() {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  private nextAlive(from: number): number {
    for (let i = 1; i <= 4; i++) {
      const idx = (from + i) % 4
      if (this.seats[idx]?.alive) return idx
    }
    return from
  }

  private randItem(): ItemType {
    return this.pick<ItemType>(['peek', 'swap', 'double', 'handcuff'])
  }

  private pick<T>(arr: T[]): T {
    return arr[Math.floor(Math.random() * arr.length)]
  }

  private shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }
}

// ────────────────────────────────────────────────────────────────────────────
// RawWSTransport：Spring Boot 原生 WebSocket
// ────────────────────────────────────────────────────────────────────────────
export class RawWSTransport implements Transport {
  private h: Handlers | null = null
  private ws: WebSocket | null = null
  private roomId = ''
  private token = ''
  private reqSeq = 0
  private lastSeq = 0
  private backoff = 1000
  private pingTimer: number | null = null
  private reconnectTimer: number | null = null
  private queue: ClientEvent[] = []

  constructor(private url: string) {}

  setHandlers(h: Handlers) {
    this.h = h
  }

  connect(roomId: string, token: string) {
    this.roomId = roomId
    this.token = token
    this.open()
  }

  close() {
    this.cleanup()
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.ws?.close()
  }

  private open() {
    const ws = new WebSocket(`${this.url}?roomId=${this.roomId}&token=${this.token}`)
    this.ws = ws
    ws.onopen = () => {
      this.backoff = 1000
      this.flushQueue()
      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'ping' }))
      }, 15000)
    }
    ws.onmessage = (e) => {
      try {
        const env = JSON.parse(String(e.data)) as ServerEnvelope
        if (env.serverTime) this.h?.onServerTime(env.serverTime)
        if (typeof env.seq === 'number') {
          if (this.lastSeq > 0 && env.seq > this.lastSeq + 1) {
            this.send({ event: 'sync_request', payload: {} })
          }
          this.lastSeq = env.seq
        }
        this.dispatch(env)
      } catch {
        /* 非 JSON 心跳忽略 */
      }
    }
    ws.onclose = (e) => {
      this.cleanup()
      if (e.code === 4001) {
        this.h?.onClose(4001)
        return
      }
      if (e.code === 4002) {
        this.h?.onClose(4002)
        return
      }
      if (e.code === 4003) {
        this.h?.onClose(4003)
        return
      }
      // 网络异常：指数退避重连
      this.reconnectTimer = window.setTimeout(() => {
        this.backoff = Math.min(this.backoff * 2, 8000)
        this.open()
      }, this.backoff)
    }
  }

  private dispatch(env: ServerEnvelope) {
    const h = this.h
    if (!h) return
    switch (env.event) {
      case 'room_snapshot': h.onSnapshot(env.payload); break
      case 'state_changed': h.onStateChanged(env.payload); break
      case 'round_started': h.onRoundStarted(env.payload); break
      case 'turn_started': h.onTurnStarted(env.payload); break
      case 'item_used': h.onItemUsed(env.payload); break
      case 'peek_result': h.onPeekResult(env.payload); break
      case 'action_result': h.onActionResult(env.payload); break
      case 'accuse_started': h.onAccuseStarted(env.payload); break
      case 'accuse_result': h.onAccuseResult(env.payload); break
      case 'chat_broadcast': h.onChatBroadcast(env.payload); break
      case 'typing_changed': h.onTypingChanged(env.payload); break
      case 'ai_thought': h.onAiThought(env.payload); break
      case 'seat_presence': h.onSeatPresence(env.payload); break
      case 'game_over': h.onGameOver(env.payload); break
      case 'error': h.onError(env.payload?.code ?? 'BAD_REQUEST', env.payload?.message ?? ''); break
      default: break
    }
  }

  send(ev: ClientEvent) {
    const env: ClientEnvelope = { ...ev, reqId: `c-${++this.reqSeq}` }
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(env))
    } else {
      this.queue.push(ev)
    }
  }

  private flushQueue() {
    while (this.queue.length && this.ws?.readyState === WebSocket.OPEN) {
      const ev = this.queue.shift()!
      const env: ClientEnvelope = { ...ev, reqId: `c-${++this.reqSeq}` }
      this.ws.send(JSON.stringify(env))
    }
  }

  private cleanup() {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }
}
