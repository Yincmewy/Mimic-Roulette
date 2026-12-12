// 全自动自玩冒烟测试：在 Node 里跑完整对局（加速时钟），抓逻辑 bug
// 运行：node scripts/build-test.mjs && node .tmp/selftest.cjs
declare const globalThis: any

// ── 浏览器环境 shim ────────────────────────────────────────────────────────
const realSetTimeout = globalThis.setTimeout
const realSetInterval = globalThis.setInterval
const realClearTimeout = globalThis.clearTimeout
const realClearInterval = globalThis.clearInterval

const store: Record<string, string> = {}
;(globalThis as any).window = globalThis
;(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => {
    store[k] = v
  },
  removeItem: (k: string) => {
    delete store[k]
  },
}
;(globalThis as any).location = { origin: 'http://localhost:5173' }
// 加速时钟：setTimeout ≤ 6ms，setInterval 20ms
;(globalThis as any).setTimeout = (fn: () => void, ms?: number) =>
  realSetTimeout(fn, Math.min(ms ?? 0, 6))
;(globalThis as any).setInterval = (fn: () => void, ms?: number) =>
  realSetInterval(fn, Math.min(ms ?? 0, 20))

import { createRoom, joinRoom, randomNickname } from '../src/api'
import { MockTransport, RawWSTransport } from '../src/net'
import type { Handlers } from '../src/net'
import type { AuditChoice, Snapshot } from '../src/types'

interface Stats {
  events: Record<string, number>
  errors: string[]
  snapshots: number
  actions: number
  rounds: number
  gameOver: number
  audits: number
  exceptions: string[]
}

function makeStats(): Stats {
  return { events: {}, errors: [], snapshots: 0, actions: 0, rounds: 0, gameOver: 0, audits: 0, exceptions: [] }
}

function attach(t: MockTransport, stats: Stats, vote?: AuditChoice): { snapshot: () => Snapshot | null } {
  let last: Snapshot | null = null
  const h: Handlers = {
    onSnapshot: (s) => {
      stats.snapshots++
      last = s
    },
    onStateChanged: () => {},
    onRoundStarted: () => {
      stats.rounds++
    },
    onTurnStarted: () => {},
    onItemUsed: () => {},
    onPeekResult: () => {},
    onActionResult: () => {
      stats.actions++
    },
    onAccuseStarted: () => {},
    onAccuseResult: () => {},
    onAuditStarted: ({ auditId }) => {
      // 加速时钟下，整个投票窗口只有 6ms，直接在开窗事件投票。
      if (vote && last?.seats.some((seat) => seat.seatId === last?.you?.seatId && seat.alive)) {
        t.send({ event: 'audit_vote', payload: { auditId, choice: vote } })
      }
    },
    onAuditResult: () => {
      stats.audits++
    },
    onAuditCaption: () => {},
    onChatBroadcast: () => {},
    onTypingChanged: () => {},
    onAiThought: () => {},
    onSeatPresence: () => {},
    onGameOver: () => {
      stats.gameOver++
    },
    onError: (code, msg) => {
      stats.errors.push(`${code}: ${msg}`)
    },
    onServerTime: () => {},
    onClose: () => {},
  }
  const wrapped: Handlers = {}
  for (const k of Object.keys(h) as (keyof Handlers)[]) {
    ;(wrapped as any)[k] = (...args: any[]) => {
      try {
        ;(h[k] as any)(...args)
        stats.events[k] = (stats.events[k] ?? 0) + 1
      } catch (e) {
        stats.exceptions.push(`${k}: ${(e as Error).message}`)
      }
    }
  }
  t.setHandlers(wrapped)
  return { snapshot: () => last }
}

async function waitFor(cond: () => boolean, timeoutMs: number, label: string): Promise<boolean> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) {
      console.log(`  ✗ 超时等待: ${label}`)
      return false
    }
    await new Promise((r) => realSetTimeout(r, 50))
  }
  return true
}

async function testScreenFullGame() {
  console.log('\n=== 测试 1：大屏全自动对局（含酒保对账，无人干预自玩到底）===')
  const stats = makeStats()
  const room = await createRoom(2) // 2 真人 + 2 AI → auditEnabled
  if (!room.ok) return console.log('  ✗ 开房失败')
  const t = new MockTransport()
  const { snapshot } = attach(t, stats)
  t.connect(room.data.roomId, room.data.screenKey)

  await waitFor(() => snapshot() !== null, 2000, '首帧快照')
  if (snapshot()?.state !== 'LOBBY') console.log('  ✗ 初始状态应为 LOBBY，实际', snapshot()?.state)
  if (snapshot()?.lobby == null) console.log('  ✗ LOBBY 快照缺少 lobby 字段')
  if (!snapshot()?.auditEnabled) console.log('  ✗ 2+2 桌 auditEnabled 应为 true')

  t.send({ event: 'host_start', payload: { fillWithAi: true } })
  const finished = await waitFor(() => stats.gameOver > 0, 60000, '对局结束（最多 60s）')
  await waitFor(() => snapshot()?.state === 'GAME_OVER', 3000, 'GAME_OVER 快照')

  console.log(`  开房房间: ${room.data.roomId}  结束: ${finished ? '✓' : '✗'}`)
  console.log(`  回合结算: ${stats.actions} 次，轮数: ${stats.rounds} 轮，对账: ${stats.audits} 次`)
  console.log(`  快照数: ${stats.snapshots}，game_over: ${stats.gameOver}`)
  console.log(`  handler 异常: ${stats.exceptions.length ? stats.exceptions.join('; ') : '无'}`)
  console.log(`  错误事件: ${stats.errors.length ? stats.errors.join('; ') : '无'}`)
  const s = snapshot()
  const history = s?.auditHistory ?? []
  const camps = s?.godView?.camps ?? {}
  const auditOk = history.length === 2 && stats.audits === 2 &&
    history[1].checkedSeats.filter((id) => history[0].checkedSeats.includes(id)).length === 1
  const votesOk = history.every((a) => {
    const [first, second] = a.checkedSeats
    return a.votes.length === 4 && a.votes.every((v) => ['TRUST', 'DOUBT', 'ABSTAIN', 'OUT'].includes(v)) &&
      a.checkedSeats.length === 2 &&
      a.aiCount === 1 && camps[first] !== camps[second]
  })
  console.log(`  对账历史: ${history.length} 条，投票、异阵营与交叉校验 ${auditOk && votesOk ? '✓' : '✗'}`)
  return finished && stats.exceptions.length === 0 && stats.errors.length === 0 && auditOk && votesOk
}

async function testPlayerFullGame() {
  console.log('\n=== 测试 2：玩家完整对局（道具/短句聊天/拍桌/对账投票/情报递减）===')
  const stats = makeStats()
  const room = await createRoom(2)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const ticket = await randomNickname(room.data.roomId)
  if (!ticket.ok) return console.log('  ✗ 抽昵称失败')
  const joined = await joinRoom(room.data.roomId, ticket.data)
  if (!joined.ok) return console.log('  ✗ 入座失败', joined.error.message)

  const t = new MockTransport()
  const { snapshot } = attach(t, stats, 'DOUBT')
  t.connect(room.data.roomId, joined.data.playerToken)
  ;(t as any).startGame() // 测试环境直接拉起开局

  let peekDone = false
  let chatOk = false
  let accuseOk = false
  let knowledgeDecayed = true
  let sawKnowledge = false
  const mySeat = joined.data.seatId

  const actionTimer = realSetInterval(() => {
    const s = snapshot()
    if (!s) return
    if (s.state === 'PLAYER_TURN' && s.currentTurnSeat === mySeat) {
      const me = s.you
      if (!chatOk && me && me.chatOptions.length > 0) {
        t.send({ event: 'chat_message', payload: { phraseId: me.chatOptions[0].phraseId } })
        chatOk = true
      }
      if (!peekDone && me?.items.includes('peek')) {
        t.send({ event: 'use_item', payload: { itemType: 'peek' } })
        if ((snapshot()?.you?.knowledge.length ?? 0) > 0) sawKnowledge = true
        peekDone = true
      }
      if (!accuseOk && s.auditHistory.length > 0 && (me?.accuseLeft ?? 0) > 0) {
        const target = s.seats.find((x) => x.alive && x.seatId !== mySeat)
        if (target) {
          t.send({ event: 'accuse_ai', payload: { targetSeat: target.seatId } })
          accuseOk = true
        }
      }
      // 拍桌会切到 ACCUSE_FREEZE：仅当仍在自己的 PLAYER_TURN 时行动
      const now = snapshot()
      if (now?.state === 'PLAYER_TURN' && now.currentTurnSeat === mySeat) {
        t.send({ event: 'player_action', payload: { action: 'DRINK_SELF' } })
        if (sawKnowledge && peekDone && (snapshot()?.you?.knowledge.length ?? 0) !== 0) knowledgeDecayed = false
      }
    }
  }, 25)

  const finished = await waitFor(() => stats.gameOver > 0, 120000, '对局结束（最多 120s）')
  realClearInterval(actionTimer)
  await waitFor(() => snapshot()?.state === 'GAME_OVER', 3000, 'GAME_OVER 快照')

  console.log(`  结束: ${finished ? '✓' : '✗'}  道具 peek: ${peekDone ? '✓' : '✗'}  短句聊天: ${chatOk ? '✓' : '✗'}  拍桌: ${accuseOk ? '✓' : '✗'}`)
  const votedOk = snapshot()?.auditHistory[0]?.votes[mySeat] === 'DOUBT'
  console.log(`  对账投票: ${votedOk ? '✓' : '✗'}  情报过期移除: ${sawKnowledge && knowledgeDecayed ? '✓' : '✗'}`)
  console.log(`  回合结算: ${stats.actions} 次，轮数: ${stats.rounds} 轮，对账: ${stats.audits} 次`)
  console.log(`  handler 异常: ${stats.exceptions.length ? stats.exceptions.join('; ') : '无'}`)
  console.log(`  错误事件: ${stats.errors.length ? stats.errors.join('; ') : '无'}`)
  const s = snapshot()
  if (s?.you) console.log(`  玩家视角: you.items 有值 ✓，godView 泄漏: ${s.godView ? '✗ 泄漏！！' : '✓ 无'}`)
  return finished && votedOk && stats.exceptions.length === 0 && !(s?.godView)
}

async function testRejections() {
  console.log('\n=== 测试 3：非法操作应被拒绝（error 事件）===')
  const stats = makeStats()
  const room = await createRoom(2)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const ticket = await randomNickname(room.data.roomId)
  if (!ticket.ok) return console.log('  ✗ 抽昵称失败')
  const joined = await joinRoom(room.data.roomId, ticket.data)
  if (!joined.ok) return console.log('  ✗ 入座失败')
  const t = new MockTransport()
  const { snapshot } = attach(t, stats)
  t.connect(room.data.roomId, joined.data.playerToken)
  await waitFor(() => snapshot() !== null, 2000, '首帧快照')

  // LOBBY 玩家操作 / 越权开桌 / 非回合拍桌 / 聊天限频 / 对账窗口外投票
  t.send({ event: 'player_action', payload: { action: 'DRINK_SELF' } })
  t.send({ event: 'host_start', payload: {} })
  t.send({ event: 'accuse_ai', payload: { targetSeat: 1 } })
  t.send({ event: 'audit_vote', payload: { auditId: 99, choice: 'TRUST' } })
  t.send({ event: 'chat_message', payload: { phraseId: 'DOUBT_IT' } })
  t.send({ event: 'chat_message', payload: { phraseId: 'TRUST_YOU' } }) // 限频
  await waitFor(() => stats.errors.length >= 5, 3000, '五个 error 事件（6 请求 = 5 错 1 对）')
  const hasRate = stats.errors.some((e) => e.startsWith('RATE_LIMITED'))
  const hasState = stats.errors.some((e) => e.startsWith('INVALID_STATE'))
  const hasForbidden = stats.errors.some((e) => e.startsWith('FORBIDDEN'))
  console.log(`  error 数: ${stats.errors.length}/5 ${stats.errors.length >= 5 ? '✓' : '✗'} | ${stats.errors.join(' | ')}`)
  console.log(`  限频 ✓/✗: ${hasRate ? '✓' : '✗'} | 状态拦截: ${hasState ? '✓' : '✗'} | 越权拦截: ${hasForbidden ? '✓' : '✗'}`)
  return stats.errors.length >= 5 && hasRate && hasState && hasForbidden
}

async function testCrossTab() {
  console.log('\n=== 测试 4：跨实例同步（大屏 host + 玩家 client，多标签页模拟）===')
  const sStats = makeStats()
  const pStats = makeStats()
  const room = await createRoom(2)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const ticket = await randomNickname(room.data.roomId)
  if (!ticket.ok) return console.log('  ✗ 抽昵称失败')
  const joined = await joinRoom(room.data.roomId, ticket.data)
  if (!joined.ok) return console.log('  ✗ 入座失败')

  const screen = new MockTransport()
  const { snapshot: snapS } = attach(screen, sStats)
  screen.connect(room.data.roomId, room.data.screenKey)
  await waitFor(() => snapS() !== null, 2000, '大屏首帧')

  const player = new MockTransport()
  const { snapshot: snapP } = attach(player, pStats)
  player.connect(room.data.roomId, joined.data.playerToken)
  await waitFor(() => snapP() !== null, 3000, '玩家首帧')

  screen.send({ event: 'host_start', payload: { fillWithAi: true } })
  player.send({ event: 'chat_message', payload: { phraseId: 'DOUBT_IT' } }) // 开局即发言（必存活）
  const synced = await waitFor(() => (snapP()?.state ?? 'LOBBY') !== 'LOBBY', 8000, '玩家端看到开局')
  const chatSynced = await waitFor(
    () => (snapS()?.recentChats ?? []).some((c) => c.phraseId === 'DOUBT_IT' && c.seatId === joined.data.seatId),
    4000,
    '大屏端收到玩家短句',
  )
  // 玩家在对账窗口投票 → 大屏对账历史最终可见
  const voteTimer = realSetInterval(() => {
    const s = snapP()
    if (s?.state === 'AUDIT_VOTE' && s.you && s.you.auditChoice == null && s.audit) {
      player.send({ event: 'audit_vote', payload: { auditId: s.audit.auditId, choice: 'TRUST' } })
    }
  }, 25)
  const auditSynced = await waitFor(() => (sStats.audits > 0 && pStats.audits > 0) || snapS()?.state === 'GAME_OVER', 30000, '两端都收到对账')
  realClearInterval(voteTimer)

  const pv = snapP()
  const sv = snapS()
  const pViewOk = !!pv?.you && !pv?.godView
  const sViewOk = !!sv?.godView
  const campsOk = sv?.godView?.camps[joined.data.seatId] === 'human' &&
    Object.values(sv?.godView?.camps ?? {}).filter((camp) => camp === 'ai').length === 2

  console.log(`  玩家端状态同步: ${synced ? '✓' : '✗'}（${snapP()?.state}）`)
  console.log(`  玩家短句→大屏: ${chatSynced ? '✓' : '✗'}`)
  console.log(`  对账跨端同步: ${auditSynced ? '✓' : '✗'}（大屏 ${sStats.audits} 次 / 玩家 ${pStats.audits} 次）`)
  console.log(`  视角隔离: 玩家 you${pv?.you ? '✓' : '✗'} / 无 godView${!pv?.godView ? '✓' : '✗'} | 大屏 godView${sViewOk ? '✓' : '✗'}`)
  console.log(`  阵营透视: ${campsOk ? '✓' : '✗'}`)
  console.log(`  handler 异常: 大屏 ${sStats.exceptions.length} / 玩家 ${pStats.exceptions.length}`)
  return synced && chatSynced && auditSynced && pViewOk && sViewOk && campsOk
}

// 故意晚投递旧连接的回调，覆盖断网、切房及主动离开三个边界。
async function testSocketRecovery() {
  const previous = globalThis.WebSocket
  const scaledTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn: () => void, ms: number) => realSetTimeout(fn, ms === 1000 ? 1 : ms)
  const sockets: Socket[] = []
  class Socket {
    static OPEN = 1
    readyState = 0
    sent: string[] = []
    onopen?: () => void
    onclose?: (event: { code: number }) => void
    onmessage?: (event: { data: string }) => void
    constructor(public url: string) { sockets.push(this) }
    send(data: string) { this.sent.push(JSON.parse(data).event) }
    open() { this.readyState = 1; this.onopen?.() }
    close() { this.readyState = 3 }
    snapshot(roomId: string) {
      this.onmessage?.({ data: JSON.stringify({ event: 'room_snapshot', payload: { roomId } }) })
    }
  }
  globalThis.WebSocket = Socket
  const client = new RawWSTransport('ws://localhost/ws')
  const snapshots: string[] = []
  const closed: number[] = []
  client.setHandlers({ onSnapshot: s => snapshots.push(s.roomId), onClose: code => closed.push(code) } as Handlers)
  const drink = () => client.send({ event: 'player_action', payload: { action: 'DRINK_SELF' } })
  try {
    client.connect('1234', 'first')
    const old = sockets[0]
    old.open()
    old.snapshot('1234')
    old.close()
    old.onclose?.({ code: 1006 })
    drink()
    await new Promise(resolve => realSetTimeout(resolve, 25))
    const restored = sockets[1]
    if (!restored?.url.includes('token=first')) throw new Error('未使用原凭证重连')
    restored.open()
    drink()
    if (restored.sent.includes('player_action')) throw new Error('重连收到新快照前重放了动作')
    restored.snapshot('1234')
    drink()
    if (restored.sent.join() !== 'player_action') throw new Error('快照恢复后未能操作')
    client.connect('5678', 'second')
    sockets[2].open()
    sockets[2].snapshot('5678')
    restored.snapshot('1234')
    restored.onclose?.({ code: 4001 })
    if (restored.readyState !== 3 || snapshots.at(-1) !== '5678' || closed.includes(4001)) {
      throw new Error('旧连接覆盖了新房间')
    }
    client.close()
    sockets[2].onclose?.({ code: 1000 })
    await new Promise(resolve => realSetTimeout(resolve, 25))
    if (sockets.length !== 3) throw new Error('主动关闭触发了重连')
    console.log('断线恢复、禁止过期动作重放、切房隔离、主动关闭 ✓')
  } finally {
    client.close()
    globalThis.WebSocket = previous
    globalThis.setTimeout = scaledTimeout
  }
}

async function main() {
  await testSocketRecovery()
  console.log('Mimic Tavern 自玩冒烟测试（协议 v1.0 扩展：预设短句 + 酒保对账，加速时钟）')
  const r1 = await testScreenFullGame()
  const r2 = await testPlayerFullGame()
  const r3 = await testRejections()
  const r4 = await testCrossTab()
  console.log('\n══════════════════════════════')
  console.log(`结果: 大屏全自动 ${r1 ? '✓' : '✗'} | 玩家完整局 ${r2 ? '✓' : '✗'} | 非法操作拦截 ${r3 ? '✓' : '✗'} | 跨标签同步 ${r4 ? '✓' : '✗'}`)
  process.exit(r1 && r2 && r3 && r4 ? 0 : 1)
}

main()
