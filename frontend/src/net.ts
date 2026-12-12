// ── 传输层 ──────────────────────────────────────────────────────────────────
// MockTransport：本地完整状态机（协议 v1.0 全部事件，含酒保对账与预设短句），
//               并通过 BroadcastChannel + localStorage 租约在多标签页间同步。
// RawWSTransport：联调 Spring Boot 原生 WebSocket（token/reqId/seq/ping/关闭码/退避重连）。
import { genMockNickname, mockRegistry } from './api'
import {
  PHRASE_CONTENT,
  type AccuseResultPayload,
  type AccuseStartedPayload,
  type ActionResultPayload,
  type AiThoughtPayload,
  type AuditCaptionPayload,
  type AuditChoice,
  type AuditResultPayload,
  type AuditStartedPayload,
  type ChatBroadcastPayload,
  type ChatEntry,
  type ChatOption,
  type ChatPhraseId,
  type ClientEnvelope,
  type ClientEvent,
  type DrinkResult,
  type ErrorCode,
  type GameOverPayload,
  type GameState,
  type ItemType,
  type ItemUsedPayload,
  type PeekResultPayload,
  type RoundStartedPayload,
  type SeatPresencePayload,
  type SeatPublic,
  type ServerEnvelope,
  type Snapshot,
  type StateChangedPayload,
  type TurnStartedPayload,
  type TypingChangedPayload,
  type YouInfo,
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
  onAuditStarted: (p: AuditStartedPayload) => void
  onAuditResult: (p: AuditResultPayload) => void
  onAuditCaption: (p: AuditCaptionPayload) => void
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
const AUDIT_MS = 10000
const FREEZE_MS = 4000
const CUPS = 6
const SAFE = 4
const POISON = 2
const MAX_HP = 3
const AUDIT_EVERY_DRINKS = 2
const MAX_AUDITS = 2
const AUDIT_ABSTAIN_CHANCE = 0.10

const BARTENDER_LINES = [
  '来，说句实话：刚才这位，你信还是不信？',
  '酒保对账时间。刚才那杯，大家心里有数吗？',
  '按老规矩，对个账：信他，还是怀疑他？',
]
const AI_INNER = [
  '下一杯是毒酒，得骗个倒霉蛋喝掉',
  '我偷看到了，但偏说反话',
  '这轮装老实人，下一轮再动手',
  '他们开始怀疑我了，转移火力',
  '手铐要用在威胁最大的人身上',
  '再熬两轮，真人就全倒了',
]

/** 基础短句（始终可选，可全桌/可点名） */
const BASE_PHRASES: ChatPhraseId[] = ['DARE_DRINK', 'TRUST_YOU', 'DOUBT_IT', 'WAIT_AND_SEE', 'YOUR_CALL']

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
  peekedThisCup: boolean
  lastToast: { fromSeat: number; result: DrinkResult } | null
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
  auditEnabled: boolean
  audit: AuditStartedPayload | null
  auditCaption: string | null
  auditHistory: AuditResultPayload[]
  votes: (AuditChoice | null)[]
  auditPendingNext: { extra: boolean; actorSeat: number } | null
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
  private turnSeat = -1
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
  private userKnowledge: { round: number; cupOffset: number; result: DrinkResult; via: ItemType }[] = []
  private timers: number[] = []
  private tickTimer: number | null = null
  private lastChatAt = new Map<number, number>()
  private turnRemainingOnFreeze = 0
  private lastAction: ActionResultPayload | null = null
  // 酒保对账
  private auditEnabled = false
  private auditSeq = 0
  private drinksConsumed = 0
  private audit: AuditStartedPayload | null = null
  private auditCaption: string | null = null
  private auditHistory: AuditResultPayload[] = []
  private votes: (AuditChoice | null)[] = [null, null, null, null]
  private auditPendingNext: { extra: boolean; actorSeat: number } | null = null
  // 跨标签页
  private channel: BroadcastChannel | null = null
  private isHost = false
  private electionResolved = false
  private pending: ClientEvent[] = []
  private remoteSeats = new Map<number, string>()
  private aiNicknames: string[] = []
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
    this.close()
    this.remoteSeats.clear()
    this.aiNicknames = []
    this.roomId = roomId
    this.role = token.startsWith('s_') ? 'screen' : 'player'
    this.userSeat = this.role === 'player' ? Number(token.split('_').pop() ?? 0) : -1
    const reg = mockRegistry[roomId]
    this.planSeats(reg?.aiCount ?? 2)
    this.phase = 'LOBBY'
    this.round = 0
    this.turnSeat = -1
    this.winner = null
    this.recentChats = []
    this.aiThoughts = []
    this.highlights = []
    this.userKnowledge = []
    this.audit = null
    this.auditCaption = null
    this.auditHistory = []
    this.votes = [null, null, null, null]
    this.auditPendingNext = null
    this.drinksConsumed = 0
    this.auditEnabled = (reg?.aiCount ?? 2) === 2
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

  // 保留已入座玩家的座位，其余座位随机分配阵营，昵称共用同一个抽签池。
  private planSeats(aiCount: number) {
    const registered = mockRegistry[this.roomId]?.names ?? {}
    const used = new Set([...Object.values(registered), ...this.remoteSeats.values()])
    // 切换人数只重排座位。预留的化名与后来入座的真人重名时才重抽。
    for (let i = 0; i < 2; i++) {
      if (!this.aiNicknames[i] || used.has(this.aiNicknames[i])) {
        this.aiNicknames[i] = genMockNickname(used).nickname
      }
      used.add(this.aiNicknames[i])
    }
    const ids = [0, 1, 2, 3]
    const available = ids.filter((id) => id !== this.userSeat && !this.remoteSeats.has(id) && registered[id] == null)
    const aiSeats = this.shuffle(available).slice(0, aiCount).sort()
    this.seats = ids.map((i) => {
      const aiIndex = aiSeats.indexOf(i)
      const nickname = aiIndex >= 0 ? this.aiNicknames[aiIndex]
        : this.remoteSeats.get(i) ?? registered[i] ?? genMockNickname(used).nickname
      used.add(nickname)
      return {
        seatId: i,
        nickname,
        hp: MAX_HP,
        alive: true,
        items: [],
        isTyping: false,
        isAI: aiIndex >= 0,
        isUser: i === this.userSeat,
        isRemoteHuman: this.remoteSeats.has(i),
        handcuffed: false,
        accuseUsed: false,
        revealed: null,
        peekedThisCup: false,
        lastToast: null,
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
      localStorage.setItem(
        this.leaseKey(),
        JSON.stringify({ uid: this.hostUid, role: this.role, ts: Date.now() } satisfies HostLease),
      )
    } catch {
      /* 存储不可用则退化为单 tab */
    }
  }

  private setupLease() {
    const lease = this.readLease()
    if (this.role === 'screen') {
      this.isHost = true
      this.writeLease()
    } else if (!lease || Date.now() - lease.ts > LEASE_TTL) {
      this.isHost = true
      this.writeLease()
    } else {
      this.isHost = false
    }
    this.electionResolved = true
    this.leaseTimer = window.setInterval(() => this.checkLease(), LEASE_BEAT)
  }

  private checkLease() {
    if (this.role === 'screen') {
      this.writeLease()
      return
    }
    const lease = this.readLease()
    if (this.isHost) {
      if (!lease || lease.uid !== this.hostUid) {
        this.isHost = false
        this.clearTimers()
        this.stopTick()
      } else {
        this.writeLease()
      }
    } else if (!lease || Date.now() - lease.ts > LEASE_TTL) {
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
      this.isHost = true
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
    if (this.phase !== 'LOBBY') return
    if (m.seatId < 0 || m.seatId > 3) return
    this.remoteSeats.set(m.seatId, m.nickname)
    const reg = mockRegistry[this.roomId]
    this.planSeats(reg?.aiCount ?? 2)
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
        this.auditEnabled = mockRegistry[this.roomId].aiCount === 2
        this.emitSnapshot()
        return true
      case 'host_start':
        if (this.role !== 'screen' || this.phase !== 'LOBBY') return false
        this.startGame()
        return true
      case 'chat_message':
        return this.handleChat(seat, ev.payload.phraseId, ev.payload.targetSeat)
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
      case 'audit_vote':
        return this.castVote(seat, ev.payload.auditId, ev.payload.choice)
      case 'typing':
        // 预设发言模式不广播输入状态，仅回 ack
        return true
      case 'sync_request':
        this.emitSnapshot()
        return true
      case 'ping':
        this.dispatch({ event: 'pong', payload: {}, serverTime: Date.now() })
        return true
      default:
        return false
    }
  }

  private rejectCode(ev: ClientEvent): ErrorCode {
    if (ev.event === 'player_action' || ev.event === 'use_item') {
      return this.phase === 'PLAYER_TURN' && this.turnSeat === this.actingSeat
        ? 'INVALID_TARGET'
        : 'NOT_YOUR_TURN'
    }
    if (ev.event === 'accuse_ai') {
      if (this.phase !== 'PLAYER_TURN') return 'INVALID_STATE'
      const actor = this.seats[this.actingSeat]
      return actor?.accuseUsed ? 'ACCUSE_USED' : 'INVALID_TARGET'
    }
    if (ev.event === 'chat_message') {
      return this.seats[this.actingSeat]?.alive ? 'RATE_LIMITED' : 'FORBIDDEN'
    }
    if (ev.event === 'audit_vote') return 'INVALID_STATE'
    if (ev.event === 'host_config' || ev.event === 'host_start') return 'FORBIDDEN'
    return 'BAD_REQUEST'
  }

  // ── 预设短句聊天（协议 5.5）──────────────────────────────────────────────
  private optionsFor(seatId: number): ChatOption[] {
    const s = this.seats[seatId]
    if (!s) return []
    const opts: ChatOption[] = BASE_PHRASES.map((id) => ({
      phraseId: id,
      content: PHRASE_CONTENT[id],
      targetSeat: null,
    }))
    if (s.peekedThisCup) {
      opts.push({ phraseId: 'SAW_THE_CUP', content: PHRASE_CONTENT.SAW_THE_CUP, targetSeat: null })
    }
    if (this.seats.some((x) => x.seatId !== seatId && x.peekedThisCup)) {
      opts.push({ phraseId: 'ASK_PEEK', content: PHRASE_CONTENT.ASK_PEEK, targetSeat: null })
    }
    if (s.lastToast) {
      const phraseId: ChatPhraseId = s.lastToast.result === 'poison' ? 'REMEMBER_TOAST' : 'LUCKY_TOAST'
      opts.push({ phraseId, content: PHRASE_CONTENT[phraseId], targetSeat: s.lastToast.fromSeat })
    }
    return opts
  }

  private handleChat(seatId: number, phraseId: ChatPhraseId, targetSeat?: number): boolean {
    const sender = this.seats[seatId]
    if (!sender?.alive) return false
    if (!PHRASE_CONTENT[phraseId]) return false
    const now = Date.now()
    if (now - (this.lastChatAt.get(seatId) ?? 0) < 1500) return false
    // 短句可用性校验（与快照 chatOptions 一致）
    const avail = this.optionsFor(seatId)
    const opt = avail.find((o) => o.phraseId === phraseId)
    if (!opt) return false
    let tgt: number | undefined = targetSeat
    if (opt.targetSeat != null) {
      tgt = opt.targetSeat // 带目标的短句原样带回
    } else if (tgt != null) {
      if (this.phase === 'LOBBY') return false // 大厅仅支持不点名发言
      const t = this.seats[tgt]
      if (!t || !t.alive || t.seatId === seatId) return false
    }
    this.lastChatAt.set(seatId, now)
    this.emitChat({ seatId, phraseId, targetSeat: tgt, content: PHRASE_CONTENT[phraseId], ts: now })
    this.schedule(() => this.mockBanter(), 1200 + Math.random() * 2000)
    return true
  }

  // ── 开局与轮转 ──────────────────────────────────────────────────────────
  private startGame() {
    mockRegistry[this.roomId].started = true
    this.auditEnabled = this.seats.filter((s) => s.isAI).length === 2
    this.round = 0
    this.winner = null
    this.drinksConsumed = 0
    this.auditSeq = 0
    this.audit = null
    this.auditCaption = null
    this.auditHistory = []
    this.votes = [null, null, null, null]
    this.auditPendingNext = null
    this.lastChatAt.clear() // 开局清空发言冷却
    this.recentChats = [] // 清空大厅聊天记录
    for (const s of this.seats) {
      s.alive = true
      s.hp = MAX_HP
      s.items = []
      s.handcuffed = false
      s.accuseUsed = false
      s.revealed = null
      s.peekedThisCup = false
      s.lastToast = null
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
    this.turnSeat = -1
    this.deadline = Date.now() + INTRO_MS
    this.emit({ event: 'round_started', payload: { round: this.round, total: CUPS, safe: SAFE, poison: POISON, dealt } })
    this.emitStateChanged()
    this.emitSnapshot()
    this.schedule(() => {
      if (this.winner) return this.finishGame()
      this.nextTurn(this.nextAlive(-1))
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
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) {
          this.emitChat({ seatId: seat, phraseId: this.pick(BASE_PHRASES), targetSeat: this.pickTarget(seat), content: '', ts: Date.now(), silent: true })
          this.emitAiThought(seat, this.pick(AI_INNER))
        }
      }, 1500 + Math.random() * 1300)
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) this.autoAct(seat)
      }, 3000 + Math.random() * 3000)
    } else if (s.isRemoteHuman || s.isUser) {
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) {
          this.emitChat({ seatId: -1, content: `时间到！${s.nickname} 被强制灌下这一杯`, ts: Date.now() })
          this.stopTick()
          this.resolve('DRINK_SELF', null, seat, true)
        }
      }, TURN_MS)
    } else {
      this.schedule(() => {
        if (this.phase === 'PLAYER_TURN' && this.turnSeat === seat) this.autoAct(seat)
      }, 3000 + Math.random() * 3000)
      if (Math.random() < 0.35) {
        this.schedule(() => {
          this.emitChat({ seatId: seat, phraseId: this.pick(BASE_PHRASES), targetSeat: this.pickTarget(seat), content: '', ts: Date.now(), silent: true })
        }, 1500)
      }
    }
  }

  private pickTarget(selfSeat: number): number | undefined {
    const alive = this.seats.filter((x) => x.alive && x.seatId !== selfSeat)
    if (!alive.length) return undefined
    return Math.random() < 0.5 ? undefined : this.pick(alive).seatId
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
    // 每喝掉一杯：窥视情报偏移减 1，过期（<0）移除；短句条件随杯失效
    this.userKnowledge = this.userKnowledge
      .map((k) => ({ ...k, cupOffset: k.cupOffset - 1 }))
      .filter((k) => k.cupOffset >= 0)
    for (const s of this.seats) {
      s.peekedThisCup = false
      s.lastToast = null
    }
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
    if (action === 'TOAST_OTHER' && drinker.alive) {
      drinker.lastToast = { fromSeat: actorSeat, result: cup } // 收杯者可回应
    }
    const doubled = this.doubled
    this.doubled = false
    if (cup === 'safe') this.safeLeft--
    else this.poisonLeft--
    this.phase = 'ACTION_RESOLVE'
    this.turnSeat = -1
    this.deadline = Date.now() + RESOLVE_MS
    this.extraTurn = extra
    this.drinksConsumed++

    if (actor.isAI && cup === 'poison') {
      const said = [...this.recentChats].reverse().find((c) => c.seatId === actorSeat)
      if (said && (said.content.includes('安全') || said.content.includes('果汁') || said.content.includes('没问题') || said.content.includes('信'))) {
        this.highlights.push({
          seatId: actorSeat,
          round: this.round,
          publicChat: said.content,
          innerThought: this.aiThoughts.filter((t) => t.seatId === actorSeat).pop()?.text ?? '',
          truth: 'poison',
        })
      }
    }

    const result: ActionResultPayload = {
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
    }
    this.lastAction = result
    this.emit({ event: 'action_result', payload: result })
    this.emitStateChanged()
    this.emitSnapshot()

    if (this.checkWin()) return this.finishGame()
    this.schedule(() => {
      if (this.winner) return
      // 四席两 AI 桌已有两条线索（含拍桌揭面）时，再给新线索就会公开全桌身份。
      const revealed = this.seats.filter((s) => s.revealed != null).length
      if (
        this.auditEnabled &&
        this.auditHistory.length < MAX_AUDITS &&
        revealed + this.auditHistory.length < 2 &&
        this.drinksConsumed % AUDIT_EVERY_DRINKS === 0
      ) {
        return this.startAudit(result, extra, actorSeat)
      }
      if (this.remainingDrinks.length === 0) return this.beginRound()
      this.nextTurn(extra ? actorSeat : this.nextAlive(actorSeat))
    }, RESOLVE_MS)
  }

  // ── 酒保对账（协议 12）───────────────────────────────────────────────────
  private startAudit(topic: ActionResultPayload, extra: boolean, actorSeat: number) {
    if (this.winner) return
    this.auditPendingNext = { extra, actorSeat }
    this.auditSeq++
    const auditId = this.auditSeq
    this.votes = [null, null, null, null]
    this.auditCaption = this.pick(BARTENDER_LINES)
    this.phase = 'AUDIT_VOTE'
    this.turnSeat = -1
    this.deadline = Date.now() + AUDIT_MS
    this.audit = { auditId, round: this.round, deadline: this.deadline, topic }
    this.emit({ event: 'audit_started', payload: this.audit })
    this.emit({ event: 'audit_caption', payload: { auditId, text: this.auditCaption } })
    this.emitStateChanged()
    this.emitSnapshot()
    // 模拟酒客无论阵营都可能等到截止弃权，已入座玩家自行投票。
    for (const s of this.seats) {
      if (!s.alive || s.isUser || s.isRemoteHuman || Math.random() < AUDIT_ABSTAIN_CHANCE) continue
      this.schedule(() => {
        if (this.phase === 'AUDIT_VOTE' && this.audit?.auditId === auditId) {
          this.castVoteInternal(s.seatId, auditId, this.pick<AuditChoice>(['TRUST', 'DOUBT']))
        }
      }, 1500 + Math.random() * 2500)
    }
    this.schedule(() => this.finalizeAudit(), AUDIT_MS)
  }

  private castVote(seatId: number, auditId: number, choice: AuditChoice): boolean {
    const s = this.seats[seatId]
    if (!s?.alive) return false
    if (this.phase !== 'AUDIT_VOTE' || !this.audit || this.audit.auditId !== auditId) return false
    if (this.votes[seatId] != null) return false // 第一张票锁定
    this.castVoteInternal(seatId, auditId, choice)
    return true
  }

  private castVoteInternal(seatId: number, auditId: number, choice: AuditChoice) {
    if (this.phase !== 'AUDIT_VOTE' || this.audit?.auditId !== auditId) return
    this.votes[seatId] = choice
    this.emitSnapshot() // 仅本人视角可见自己的 auditChoice
  }

  private finalizeAudit() {
    if (this.phase !== 'AUDIT_VOTE' || !this.audit) return
    const topic = this.audit.topic
    const auditId = this.audit.auditId
    const voteStrs = this.seats.map((s, i) =>
      !s.alive ? 'OUT' : this.votes[i] ?? 'ABSTAIN',
    )
    const checkedSeats = this.pickCheckedSeats(voteStrs)
    const result: AuditResultPayload = {
      auditId,
      round: this.round,
      topic,
      votes: voteStrs,
      checkedSeats,
      aiCount: 1,
    }
    this.auditHistory.push(result)
    this.audit = null
    this.auditCaption = null
    this.votes = [null, null, null, null]
    this.emit({ event: 'audit_result', payload: result })
    const next = this.auditPendingNext ?? { extra: false, actorSeat: topic.actorSeat }
    this.auditPendingNext = null
    this.emitSnapshot()
    // 立即续局：盘中沿连动/座次，盘空换轮
    if (this.remainingDrinks.length === 0) this.beginRound()
    else this.nextTurn(next.extra ? next.actorSeat : this.nextAlive(next.actorSeat))
  }

  /** 票型决定第一席，第二席从异阵营中抽取。复查必须与首查交叉。 */
  private pickCheckedSeats(votes: string[]): number[] {
    const trust = votes.filter((v) => v === 'TRUST').length
    const doubt = votes.filter((v) => v === 'DOUBT').length
    const anchors = this.seats.filter((s) => {
      if (trust + doubt === 0) return s.alive
      const vote = votes[s.seatId]
      return (vote === 'TRUST' && trust >= doubt) || (vote === 'DOUBT' && doubt >= trust)
    })
    const anchor = this.pick(anchors)
    const first = this.auditHistory[0]?.checkedSeats
    const partners = this.seats.filter((s) =>
      s.isAI !== anchor.isAI && (!first || first.includes(s.seatId) !== first.includes(anchor.seatId)),
    )
    return [anchor.seatId, this.pick(partners).seatId].sort((a, b) => a - b)
  }

  // ── 道具 / 拍桌 ──────────────────────────────────────────────────────────
  private useItem(item: ItemType, targetSeat?: number, swapIndex?: number): boolean {
    const s = this.seats[this.actingSeat]
    if (!s || !s.items.includes(item)) return false
    if (this.phase !== 'PLAYER_TURN' || this.turnSeat !== this.actingSeat) return false
    s.items.splice(s.items.indexOf(item), 1)
    if (item === 'peek') {
      const result = this.remainingDrinks[0] ?? 'safe'
      s.peekedThisCup = true
      if (this.actingSeat === this.userSeat) {
        this.userKnowledge = [
          ...this.userKnowledge.filter((k) => k.cupOffset >= 0),
          { round: this.round, cupOffset: 0, result, via: 'peek' },
        ]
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
      s.peekedThisCup = false // 换杯后"这杯我看过"失效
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
    if (this.phase !== 'PLAYER_TURN') return false
    const actor = this.seats[this.actingSeat]
    const target = this.seats[targetSeat]
    if (!actor?.alive || actor.accuseUsed || !target?.alive || target.seatId === this.actingSeat) return false
    actor.accuseUsed = true
    this.stopTick()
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
        // 原行动者存活：恢复其回合剩余时间（最少 5s）；已出局：按座次开新回合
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
    this.turnSeat = -1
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
          publicChat: '信你一次',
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
      case 'audit_started': h.onAuditStarted(env.payload); break
      case 'audit_result': h.onAuditResult(env.payload); break
      case 'audit_caption': h.onAuditCaption(env.payload); break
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
    this.emit({
      event: 'state_changed',
      payload: { state: this.phase, deadline: this.deadline, currentTurnSeat: this.turnSeat >= 0 ? this.turnSeat : null },
    })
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
      seats: this.seats.map((s) => ({ ...s, items: [...s.items], lastToast: s.lastToast ? { ...s.lastToast } : null })),
      recentChats: [...this.recentChats],
      aiThoughts: [...this.aiThoughts],
      auditEnabled: this.auditEnabled,
      audit: this.audit ? { ...this.audit, topic: { ...this.audit.topic } } : null,
      auditCaption: this.auditCaption,
      auditHistory: [...this.auditHistory],
      votes: [...this.votes],
      auditPendingNext: this.auditPendingNext ? { ...this.auditPendingNext } : null,
    }
  }

  private buildView(raw: RawState, serverTime: number): Snapshot {
    // LOBBY：玩家只见本人，大屏见全部已入座
    const inLobby = raw.phase === 'LOBBY'
    const seatPool: SeatSim[] =
      inLobby && this.userSeat >= 0
        ? raw.seats.filter((s) => s.seatId === this.userSeat)
        : raw.seats
    const seats: SeatPublic[] = seatPool.map((s) => ({
      seatId: s.seatId,
      nickname: s.nickname,
      hp: s.hp,
      maxHp: MAX_HP,
      alive: s.alive,
      connected: true,
      itemCount: s.items.length,
      handcuffed: s.handcuffed,
      accuseUsed: s.accuseUsed,
      isTyping: false, // 预设发言模式不广播输入状态
      revealed: s.revealed,
    }))
    const you: YouInfo | undefined =
      this.userSeat >= 0
        ? {
            seatId: this.userSeat,
            items: raw.seats[this.userSeat]?.items ?? [],
            accuseLeft: raw.seats[this.userSeat]?.accuseUsed ? 0 : 1,
            knowledge: this.userKnowledge,
            chatOptions: this.optionsFor(this.userSeat),
            auditChoice: raw.votes[this.userSeat] ?? null,
          }
        : undefined
    const humanSlots = 4 - (mockRegistry[this.roomId]?.aiCount ?? 2)
    return {
      roomId: this.roomId,
      state: raw.phase,
      deadline: raw.deadline || null,
      round: raw.round,
      currentTurnSeat: raw.turnSeat >= 0 ? raw.turnSeat : null,
      drinks: {
        total: raw.total,
        remaining: raw.remainingDrinks.length,
        safeLeft: raw.safeLeft,
        poisonLeft: raw.poisonLeft,
        currentDoubled: raw.doubled,
      },
      lobby: inLobby ? {
        humanJoined: mockRegistry[this.roomId]?.joined ?? 0,
        humanSlots,
        ...(this.role === 'screen' && { aiNicknames: raw.seats.filter(s => s.isAI).map(s => s.nickname) }),
      } : null,
      seats,
      recentChats: raw.recentChats.slice(-20),
      auditEnabled: raw.auditEnabled,
      audit: raw.phase === 'AUDIT_VOTE' ? raw.audit : null,
      auditCaption: raw.auditCaption,
      auditHistory: [...raw.auditHistory],
      you,
      godView:
        this.role === 'screen'
          ? {
              drinksQueue: [...raw.remainingDrinks],
              camps: Object.fromEntries(raw.seats.map((s) => [String(s.seatId), s.isAI ? 'ai' : 'human'])),
              seatItems: Object.fromEntries(raw.seats.map((s) => [String(s.seatId), [...s.items]])),
              aiThoughts: raw.aiThoughts.slice(-10),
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

  private emitChat(
    entry: ChatEntry & { silent?: boolean },
    phraseId?: ChatPhraseId,
    targetSeat?: number,
  ) {
    const full: ChatEntry = {
      seatId: entry.seatId,
      phraseId: entry.phraseId ?? phraseId,
      targetSeat: entry.targetSeat ?? targetSeat,
      content: entry.content || PHRASE_CONTENT[phraseId as ChatPhraseId] || '',
      ts: entry.ts,
    }
    if (!full.content) return // 静默时也应广播正文；无正文则丢弃
    this.recentChats.push(full)
    this.emit({ event: 'chat_broadcast', payload: full })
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
    this.schedule(() => {
      this.emitChat({ seatId: s.seatId, phraseId: this.pick(BASE_PHRASES), targetSeat: this.pickTarget(s.seatId), content: '', ts: Date.now(), silent: true })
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
      const idx = (from + i + 4) % 4
      if (this.seats[idx]?.alive) return idx
    }
    return (from + 4) % 4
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
  private snapshotTimer: number | null = null

  constructor(private url: string) {}

  setHandlers(h: Handlers) {
    this.h = h
  }

  connect(roomId: string, token: string) {
    this.close()
    this.backoff = 1000
    this.roomId = roomId
    this.token = token
    this.open()
  }

  close() {
    const ws = this.ws
    this.ws = null
    ws?.close()
    if (this.pingTimer !== null) clearInterval(this.pingTimer)
    if (this.snapshotTimer !== null) clearTimeout(this.snapshotTimer)
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer)
    this.snapshotTimer = this.pingTimer = this.reconnectTimer = null
  }

  private disconnected(code: number) {
    this.close()
    this.h?.onClose(code)
    if (code === 4001 || code === 4002 || code === 4003) return
    this.reconnectTimer = window.setTimeout(() => {
      this.backoff = Math.min(this.backoff * 2, 8000)
      this.open()
    }, this.backoff)
  }

  private awaitSnapshot() {
    if (this.snapshotTimer === null) {
      this.snapshotTimer = window.setTimeout(() => this.disconnected(1006), 5000)
    }
  }

  private open() {
    const query = new URLSearchParams({ roomId: this.roomId, token: this.token })
    const ws = new WebSocket(`${this.url}?${query}`)
    this.ws = ws
    this.lastSeq = 0
    this.awaitSnapshot()
    let lastFrame = Date.now()
    ws.onopen = () => {
      if (ws !== this.ws) return
      this.pingTimer = window.setInterval(() => {
        if (Date.now() - lastFrame > 20000) this.disconnected(1006)
        else if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'ping' }))
      }, 10000)
    }
    ws.onmessage = (e) => {
      if (ws !== this.ws) return
      let env: ServerEnvelope
      try {
        env = JSON.parse(String(e.data))
      } catch {
        return // 非 JSON 心跳
      }
      lastFrame = Date.now()
      if (env.serverTime) this.h?.onServerTime(env.serverTime)
      if (env.event === 'room_snapshot') {
        if (this.snapshotTimer !== null) clearTimeout(this.snapshotTimer)
        this.snapshotTimer = null
        this.backoff = 1000
      } else if (this.lastSeq && env.seq && env.seq > this.lastSeq + 1) {
        this.send({ event: 'sync_request', payload: {} })
      }
      if (typeof env.seq === 'number') this.lastSeq = env.seq
      this.dispatch(env)
    }
    ws.onclose = (e) => {
      if (ws === this.ws) this.disconnected(e.code)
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
      case 'audit_started': h.onAuditStarted(env.payload); break
      case 'audit_result': h.onAuditResult(env.payload); break
      case 'audit_caption': h.onAuditCaption(env.payload); break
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
    // 新快照到达前，旧回合的操作不能排队重放。
    if (this.ws?.readyState !== WebSocket.OPEN || this.snapshotTimer !== null) return
    if (ev.event === 'sync_request') this.awaitSnapshot()
    const env: ClientEnvelope = { ...ev, reqId: `c-${++this.reqSeq}` }
    this.ws.send(JSON.stringify(env))
  }
}
