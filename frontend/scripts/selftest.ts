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

import { createRoom, joinRoom } from '../src/api'
import { MockTransport } from '../src/net'
import type { Handlers } from '../src/net'
import type { ServerEnvelope, Snapshot } from '../src/types'

interface Stats {
  events: Record<string, number>
  errors: string[]
  snapshots: number
  actions: number
  rounds: number
  gameOver: number
  exceptions: string[]
}

function makeStats(): Stats {
  return { events: {}, errors: [], snapshots: 0, actions: 0, rounds: 0, gameOver: 0, exceptions: [] }
}

function attach(t: MockTransport, stats: Stats): { snapshot: () => Snapshot | null } {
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
  console.log('\n=== 测试 1：大屏全自动对局（无人干预，AI 与模拟真人自玩到底）===')
  const stats = makeStats()
  const room = await createRoom(1)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const t = new MockTransport()
  const { snapshot } = attach(t, stats)
  t.connect(room.data.roomId, room.data.screenKey)

  await waitFor(() => snapshot() !== null, 2000, '首帧快照')
  if (snapshot()?.state !== 'LOBBY') console.log('  ✗ 初始状态应为 LOBBY，实际', snapshot()?.state)

  t.send({ event: 'host_start', payload: { fillWithAi: true } })
  const finished = await waitFor(() => stats.gameOver > 0, 60000, '对局结束（最多 60s）')
  await waitFor(() => snapshot()?.state === 'GAME_OVER', 3000, 'GAME_OVER 快照')

  console.log(`  开房房间: ${room.data.roomId}  结束: ${finished ? '✓' : '✗'}`)
  console.log(`  回合结算 action_result: ${stats.actions} 次，轮数: ${stats.rounds} 轮`)
  console.log(`  快照数: ${stats.snapshots}，game_over 事件: ${stats.gameOver}`)
  console.log(`  handler 异常: ${stats.exceptions.length ? stats.exceptions.join('; ') : '无'}`)
  console.log(`  错误事件: ${stats.errors.length ? stats.errors.join('; ') : '无'}`)
  const s = snapshot()
  if (s?.godView) {
    const drinksOk = s.godView.drinksQueue.length === s.drinks.remaining
    console.log(`  大屏透视: 队列 ${s.godView.drinksQueue.length} 杯 vs 剩余 ${s.drinks.remaining} 杯 → ${drinksOk ? '✓ 一致' : '✗ 不一致！'}`)
  }
  return finished && stats.exceptions.length === 0 && stats.errors.length === 0
}

async function testPlayerFullGame() {
  console.log('\n=== 测试 2：玩家完整对局（含道具/聊天/拍桌指认）===')
  const stats = makeStats()
  const room = await createRoom(2)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const joined = await joinRoom(room.data.roomId, '测试员')
  if (!joined.ok) return console.log('  ✗ 入座失败', joined.error.message)

  const t = new MockTransport()
  const { snapshot } = attach(t, stats)
  t.connect(room.data.roomId, joined.data.playerToken)
  // 测试环境直接拉起开局（真实流程由大屏 host_start）
  ;(t as any).startGame()

  let peekOk = false
  let swapOk = false
  let chatOk = false
  let accuseOk = false
  let knowledgeDecayed = true
  let sawKnowledge = false
  let mySeat = joined.data.seatId

  // 监听自己的回合，动手操作
  const actionTimer = realSetInterval(async () => {
    const s = snapshot()
    if (!s) return
    if (s.state === 'PLAYER_TURN' && s.currentTurnSeat === mySeat) {
      const me = s.you
      if (me && me.items.length > 0 && !stats.events.onPeekResult) {
        t.send({ event: 'use_item', payload: { itemType: 'peek' } })
        // peek 后快照应包含情报（cupOffset=0）
        if ((snapshot()?.you?.knowledge.length ?? 0) > 0) sawKnowledge = true
        // 立刻喝掉 → cupOffset 减 1 → 过期移除（协议 6.2）
        t.send({ event: 'player_action', payload: { action: 'DRINK_SELF' } })
        if (sawKnowledge && (snapshot()?.you?.knowledge.length ?? 0) !== 0) knowledgeDecayed = false
        peekOk = true
      } else if (!swapOk && s.drinks.remaining > 1 && me?.items.includes('swap')) {
        t.send({ event: 'use_item', payload: { itemType: 'swap', swapIndex: 1 } })
        swapOk = true
      } else {
        if (!chatOk) {
          t.send({ event: 'chat_message', payload: { content: '这杯稳了' } })
          chatOk = true
        }
        if (!accuseOk && s.seats.some((x) => x.alive && x.seatId !== mySeat) && (s.you?.accuseLeft ?? 0) > 0) {
          const target = s.seats.find((x) => x.alive && x.seatId !== mySeat)!
          t.send({ event: 'accuse_ai', payload: { targetSeat: target.seatId } })
          accuseOk = true
        }
        t.send({ event: 'player_action', payload: { action: 'DRINK_SELF' } })
      }
    }
  }, 25)

  const finished = await waitFor(() => stats.gameOver > 0, 120000, '对局结束（最多 120s）')
  realClearInterval(actionTimer)
  await waitFor(() => snapshot()?.state === 'GAME_OVER', 3000, 'GAME_OVER 快照')

  console.log(`  结束: ${finished ? '✓' : '✗'}  道具 peek: ${peekOk ? '✓' : '✗'}  swap: ${swapOk ? '✓' : '✗'}`)
  console.log(`  聊天: ${chatOk ? '✓' : '✗'}  拍桌: ${accuseOk ? '✓' : '✗'}`)
  console.log(`  情报过期移除（cupOffset 递减）: ${sawKnowledge && knowledgeDecayed ? '✓' : '✗'}`)
  console.log(`  回合结算: ${stats.actions} 次，轮数: ${stats.rounds} 轮`)
  console.log(`  handler 异常: ${stats.exceptions.length ? stats.exceptions.join('; ') : '无'}`)
  console.log(`  错误事件: ${stats.errors.length ? stats.errors.join('; ') : '无'}`)
  const s = snapshot()
  if (s?.you) console.log(`  玩家视角检查: you.items 有值 ${s.you.items.length > 0 ? '✓' : '(本轮无道具)'}，godView 泄漏给玩家: ${s.godView ? '✗ 泄漏！！' : '✓ 无'}`)
  return finished && stats.exceptions.length === 0 && !(s?.godView)
}

async function testRejections() {
  console.log('\n=== 测试 3：非法操作应被拒绝（error 事件）===')
  const stats = makeStats()
  const room = await createRoom(1)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const joined = await joinRoom(room.data.roomId, '违规者')
  if (!joined.ok) return console.log('  ✗ 入座失败')
  const t = new MockTransport()
  const { snapshot } = attach(t, stats)
  t.connect(room.data.roomId, joined.data.playerToken)
  await waitFor(() => snapshot() !== null, 2000, '首帧快照')

  // LOBBY 时玩家试图操作 → error
  t.send({ event: 'player_action', payload: { action: 'DRINK_SELF' } })
  // 玩家无权 host_start → error
  t.send({ event: 'host_start', payload: {} })
  // LOBBY 时拍桌 → INVALID_STATE
  t.send({ event: 'accuse_ai', payload: { targetSeat: 1 } })
  // 聊天限频：连发两条 → 第二条 RATE_LIMITED（1 条/1.5s）
  t.send({ event: 'chat_message', payload: { content: '第一条' } })
  t.send({ event: 'chat_message', payload: { content: '第二条（应被限频）' } })
  await waitFor(() => stats.errors.length >= 4, 3000, '四个 error 事件')
  console.log(`  收到的 error: ${stats.errors.length >= 4 ? '✓' : '✗'} ${stats.errors.join(' | ')}`)
  const hasRate = stats.errors.some((e) => e.startsWith('RATE_LIMITED'))
  const hasState = stats.errors.some((e) => e.startsWith('INVALID_STATE'))
  console.log(`  限频 RATE_LIMITED: ${hasRate ? '✓' : '✗'} | 非回合拍桌 INVALID_STATE: ${hasState ? '✓' : '✗'}`)
  return stats.errors.length >= 4 && hasRate && hasState
}

async function testCrossTab() {
  console.log('\n=== 测试 4：跨实例同步（大屏 host + 玩家 client，模拟多标签页）===')
  const sStats = makeStats()
  const pStats = makeStats()
  const room = await createRoom(1)
  if (!room.ok) return console.log('  ✗ 开房失败')
  const joined = await joinRoom(room.data.roomId, '手机玩家')
  if (!joined.ok) return console.log('  ✗ 入座失败')

  const screen = new MockTransport()
  const { snapshot: snapS } = attach(screen, sStats)
  screen.connect(room.data.roomId, room.data.screenKey)
  await waitFor(() => snapS() !== null, 2000, '大屏首帧')
  await new Promise((r) => realSetTimeout(r, 350)) // 等竞选完成（screen 成为 host）

  const player = new MockTransport()
  const { snapshot: snapP } = attach(player, pStats)
  player.connect(room.data.roomId, joined.data.playerToken)
  await new Promise((r) => realSetTimeout(r, 350)) // 等 player 收到 host-alive，成为 client

  // 大屏开局 → 玩家端应收到同一局的状态
  screen.send({ event: 'host_start', payload: { fillWithAi: true } })
  // 开局后立刻发言（此刻玩家必存活；host 在任意阶段都受理存活者聊天）
  player.send({ event: 'chat_message', payload: { content: '手机端发言测试' } })
  const synced = await waitFor(() => (snapP()?.state ?? 'LOBBY') !== 'LOBBY', 8000, '玩家端看到开局')

  // 玩家聊天 → 大屏端 recentChats 应出现
  const chatSynced = await waitFor(
    () => (snapS()?.recentChats ?? []).some((c) => c.content === '手机端发言测试'),
    4000,
    '大屏端收到玩家发言',
  )

  // 玩家视角：有 you 无 godView；大屏视角：有 godView
  const pv = snapP()
  const sv = snapS()
  const pViewOk = !!pv?.you && !pv?.godView
  const sViewOk = !!sv?.godView
  // 大屏 godView 的 AI 阵营与玩家座位（seat 0 为真人）应一致
  const campsOk = sv?.godView?.camps['0'] === 'human' && Object.values(sv?.godView?.camps ?? {}).includes('ai')

  console.log(`  玩家端状态同步: ${synced ? '✓' : '✗'}（${snapP()?.state}）`)
  console.log(`  玩家发言→大屏: ${chatSynced ? '✓' : '✗'}`)
  console.log(`  视角隔离: 玩家 you${pv?.you ? '✓' : '✗'} / 无 godView${!pv?.godView ? '✓' : '✗'} | 大屏 godView${sViewOk ? '✓' : '✗'}`)
  console.log(`  阵营透视: ${campsOk ? '✓' : '✗'}`)
  console.log(`  handler 异常: 大屏 ${sStats.exceptions.length} / 玩家 ${pStats.exceptions.length}`)
  return synced && chatSynced && pViewOk && sViewOk && campsOk
}

async function main() {
  console.log('Mimic Tavern 自玩冒烟测试（加速时钟）')
  const r1 = await testScreenFullGame()
  const r2 = await testPlayerFullGame()
  const r3 = await testRejections()
  const r4 = await testCrossTab()
  console.log('\n══════════════════════════════')
  console.log(`结果: 大屏全自动 ${r1 ? '✓' : '✗'} | 玩家完整局 ${r2 ? '✓' : '✗'} | 非法操作拦截 ${r3 ? '✓' : '✗'} | 跨标签同步 ${r4 ? '✓' : '✗'}`)
  process.exit(r1 && r2 && r3 && r4 ? 0 : 1)
}

main()
