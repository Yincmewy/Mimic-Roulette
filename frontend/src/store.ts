import { create } from 'zustand'
import { MockTransport, RawWSTransport, type Transport } from './net'
import {
  createRoom,
  joinRoom,
  loadSession,
  loadToken,
  saveSession,
  saveToken,
  USE_MOCK,
  clearSession,
  clearToken,
} from './api'
import { playAccuseSuccessCombo, playBgm, playPresetCategory, sfx } from './audio'
import { ERROR_TEXT } from './types'
import type {
  ActionResultPayload,
  AuditResultPayload,
  ChatEntry,
  ChatPhraseId,
  GameOverPayload,
  ItemType,
  NicknameTicket,
  Role,
  Snapshot,
} from './types'

// Mock（本地演示）/ RawWS（联调 Spring Boot）。
// 手机联调：WS 自动跟随页面所在主机（如 172.20.10.3:8080），无需改 IP；
// 端口可用环境变量 VITE_WS_PORT 覆盖。
const WS_PORT = (import.meta.env.VITE_WS_PORT as string | undefined) ?? '8080'
const WS_HOST = window.location.hostname || 'localhost'
const wsUrl = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${WS_HOST}:${WS_PORT}/ws`

export const transport: Transport = USE_MOCK
  ? new MockTransport()
  : new RawWSTransport(wsUrl)

export interface FX {
  redFlash: number
  shake: number
  glitch: number
  accuse: { targetSeat: number; success: boolean } | null
  banner: string
  auditFx: AuditResultPayload | null // 对账结果浮层
}

interface GameStore {
  role: Role | null
  roomId: string
  nickname: string
  mySeatId: number | null
  snapshot: Snapshot | null
  chat: ChatEntry[]
  gameOver: GameOverPayload | null
  clockOffset: number
  errorToast: string
  busy: boolean
  fx: FX
  selectTarget: 'toast' | 'handcuff' | 'swap' | 'accuse' | null

  // 流程
  createRoomAsScreen: (aiCount: number) => Promise<boolean>
  joinAsPlayer: (roomId: string, ticket: NicknameTicket) => Promise<{ ok: boolean; msg?: string }>
  reconnect: () => boolean
  restoreSession: () => boolean
  requestSync: () => void
  // 房主
  hostConfig: (n: number) => void
  hostStart: () => void
  // 对局
  sendPhrase: (phraseId: ChatPhraseId, targetSeat?: number) => void
  vote: (choice: 'TRUST' | 'DOUBT') => void
  act: (action: 'DRINK_SELF' | 'TOAST_OTHER', targetSeat?: number) => void
  useItem: (item: ItemType, targetSeat?: number, swapIndex?: number) => void
  accuse: (targetSeat: number) => void
  setSelectTarget: (t: GameStore['selectTarget']) => void
  // FX 清理
  clearAccuse: () => void
  clearBanner: () => void
  clearAuditFx: () => void
  clearError: () => void
}

function fxOf(partial: Partial<FX>): FX {
  return { redFlash: 0, shake: 0, glitch: 0, accuse: null, banner: '', auditFx: null, ...partial }
}

export const useGame = create<GameStore>((set, get) => {
  const seatName = (s: Snapshot, id: number) => s.seats.find((x) => x.seatId === id)?.nickname ?? `${id + 1}号`

  transport.setHandlers({
    onSnapshot(s) {
      // 开局座位可能被服务端重排：以快照 you.seatId 为准
      if (s.you && s.you.seatId !== get().mySeatId) set({ mySeatId: s.you.seatId })
      set({ snapshot: s })
    },
    onServerTime(t) {
      set({ clockOffset: t - Date.now() })
    },
    onStateChanged() {
      // 快照随后到达，此处无需处理
    },
    onRoundStarted(p) {
      if (get().role === 'screen') playPresetCategory('round_started')
      sfx.roundStart()
      set({ fx: fxOf({ banner: `第 ${p.round} 轮 · ${p.total} 杯 = ${p.safe} 安全 + ${p.poison} 毒酒，洗牌发道具` }) })
    },
    onTurnStarted(p) {
      const my = get().mySeatId
      if (p.skipped.includes(my ?? -1)) {
        sfx.slam()
        set({ fx: fxOf({ banner: '你被手铐铐住，本回合跳过！' }) })
      } else if (p.seatId === my) {
        sfx.pop()
        set({ fx: fxOf({ banner: p.extraTurn ? '安全酒！连动一回合' : '轮到你行动了' }) })
      }
    },
    onItemUsed(p) {
      if (get().role === 'screen' && p.itemType === 'double') playPresetCategory('item_double')
      const s = get().snapshot
      const actor = s ? seatName(s, p.actorSeat) : `${p.actorSeat + 1}号`
      if (p.itemType === 'peek') sfx.glass()
      else if (p.itemType === 'swap') sfx.ice()
      else if (p.itemType === 'double') sfx.pour()
      else sfx.slam()
      const texts: Record<ItemType, string> = {
        peek: `${actor} 偷看了一眼`,
        swap: `${actor} 用了暗手调包（换了哪两杯？只有 TA 知道）`,
        double: `${actor} 给当前这杯加了烈酒加倍`,
        handcuff: `${actor} 用禁酒手铐锁住了 ${p.targetSeat != null ? seatName(get().snapshot!, p.targetSeat) : ''} 的下一次行动`,
      }
      set({ fx: fxOf({ banner: texts[p.itemType] }) })
    },
    onPeekResult(p) {
      set({
        fx: fxOf({
          banner: `👁️ 你偷看到即将被喝的这一杯是【${p.result === 'poison' ? '恶魔毒酒 ☠️' : '安全果酒 🍹'}】`,
        }),
      })
    },
    onActionResult(p: ActionResultPayload) {
      const s = get().snapshot
      const actor = s ? seatName(s, p.actorSeat) : `${p.actorSeat + 1}号`
      const drinker = s ? seatName(s, p.drinkerSeat) : `${p.drinkerSeat + 1}号`
      if (p.drinkResult === 'poison') {
        if (get().role === 'screen') playPresetCategory('poison_hit')
        sfx.poison()
        sfx.heartbeat()
        set({
          fx: fxOf({
            redFlash: Date.now(),
            shake: Date.now(),
            banner: p.timeout
              ? `⏰ ${drinker} 超时被强制灌下毒酒，扣 ${p.damage} 血！`
              : `☠️ ${drinker} 喝到了恶魔毒酒，扣 ${p.damage} 血${p.doubled ? '（加倍）' : ''}！`,
          }),
        })
      } else {
        sfx.safe()
        set({
          fx: fxOf({
            banner:
              p.action === 'DRINK_SELF'
                ? `🍹 ${actor} 自饮安全果酒${p.extraTurn ? '，摸 1 道具 + 连动一回合' : ''}`
                : `🍹 ${drinker} 被敬了一杯安全果酒，无事发生`,
          }),
        })
      }
    },
    onAccuseStarted(p) {
      if (get().role === 'screen') playPresetCategory('accuse_started')
      sfx.freeze()
      set({ fx: fxOf({ accuse: { targetSeat: p.targetSeat, success: true }, banner: '拍桌指认！全场冻结 4 秒' }) })
    },
    onAccuseResult(p) {
      if (p.success) {
        if (get().role === 'screen') playAccuseSuccessCombo()
        sfx.alarm()
        set({
          fx: fxOf({ glitch: Date.now(), accuse: { targetSeat: p.targetSeat, success: true }, banner: '揭穿成功！AI 电子故障，爆头淘汰' }),
        })
      } else {
        if (get().role === 'screen') playPresetCategory('accuse_fail')
        sfx.slam()
        set({
          fx: fxOf({ redFlash: Date.now(), shake: Date.now(), accuse: { targetSeat: p.targetSeat, success: false }, banner: '指认失败！你被灌下双倍毒酒（扣 2 血）' }),
        })
      }
    },
    onChatBroadcast(p) {
      set((st) => ({ chat: [...st.chat.slice(-80), p] }))
      if (p.seatId >= 0) sfx.pop()
    },
    onAuditStarted() {
      sfx.slam()
      set({ fx: fxOf({ banner: '🍸 酒保对账：你信这位行动者吗？10 秒暗票' }) })
    },
    onAuditCaption(p) {
      // 酒保开场白：快照 auditCaption 会带；此处仅提示音
      void p
    },
    onAuditResult(p) {
      sfx.ice()
      set({ fx: fxOf({ auditFx: p }) })
    },
    onTypingChanged(p) {
      set((st) => {
        if (!st.snapshot) return {}
        const seats = st.snapshot.seats.map((s) => (s.seatId === p.seatId ? { ...s, isTyping: p.typing } : s))
        return { snapshot: { ...st.snapshot, seats } }
      })
    },
    onAiThought(p) {
      // 大屏内心 OS：追加进 snapshot.godView.aiThoughts
      set((st) => {
        if (!st.snapshot?.godView) return {}
        return {
          snapshot: {
            ...st.snapshot,
            godView: { ...st.snapshot.godView, aiThoughts: [...st.snapshot.godView.aiThoughts.slice(-5), p] },
          },
        }
      })
    },
    onSeatPresence(p) {
      set((st) => {
        if (!st.snapshot) return {}
        const seats = st.snapshot.seats.map((s) => (s.seatId === p.seatId ? { ...s, connected: p.connected } : s))
        return { snapshot: { ...st.snapshot, seats } }
      })
    },
    onGameOver(p) {
      if (p.winner === 'human') sfx.victory()
      else sfx.defeat()
      set({ gameOver: p })
    },
    onError(code, message) {
      if (code === 'INVALID_TOKEN') {
        // 协议 3.3：清除本地 token，回到扫码页
        clearToken(get().roomId)
        clearSession()
        location.hash = '#/join'
      }
      set({ errorToast: message || ERROR_TEXT[code] || code })
    },
    onClose(code) {
      if (code === 4001) {
        // token 无效 / 房间不存在：清 token 回扫码页
        clearToken(get().roomId)
        clearSession()
        location.hash = '#/join'
      } else if (code === 4002) {
        // 被顶号：提示，不自动重连（RawWS 已停止重连）
        set({ errorToast: '账号在别处登录，本页已断开' })
      } else if (code === 4003) {
        // 房间已解散：回首页
        clearToken(get().roomId)
        clearSession()
        location.hash = '#/join'
      }
    },
  })

  return {
    role: null,
    roomId: '',
    nickname: '',
    mySeatId: null,
    snapshot: null,
    chat: [],
    gameOver: null,
    clockOffset: 0,
    errorToast: '',
    busy: false,
    fx: fxOf({}),
    selectTarget: null,

    async createRoomAsScreen(aiCount) {
      const res = await createRoom(aiCount)
      if (!res.ok) {
        set({ errorToast: ERROR_TEXT[res.error.code] })
        return false
      }
      saveToken(res.data.roomId, res.data.screenKey)
      saveSession({ roomId: res.data.roomId, role: 'screen', nickname: '大屏' })
      set({ role: 'screen', roomId: res.data.roomId, nickname: '大屏', mySeatId: null })
      transport.connect(res.data.roomId, res.data.screenKey)
      playBgm('game')
      return true
    },

    async joinAsPlayer(roomId, ticket) {
      const res = await joinRoom(roomId, ticket)
      if (!res.ok) {
        set({ errorToast: ERROR_TEXT[res.error.code] })
        return { ok: false, msg: ERROR_TEXT[res.error.code] }
      }
      saveToken(roomId, res.data.playerToken)
      saveSession({ roomId, role: 'player', nickname: res.data.nickname })
      set({ role: 'player', roomId, nickname: res.data.nickname, mySeatId: res.data.seatId })
      transport.connect(roomId, res.data.playerToken)
      playBgm('lobby')
      return { ok: true }
    },

    reconnect() {
      const st = get()
      if (!st.roomId || !st.role) return false
      const token = loadToken(st.roomId)
      if (!token) return false
      transport.connect(st.roomId, token)
      return true
    },

    restoreSession() {
      const session = loadSession()
      if (!session) return false
      const token = loadToken(session.roomId)
      if (!token) return false
      set({ roomId: session.roomId, role: session.role, nickname: session.nickname })
      transport.connect(session.roomId, token)
      return true
    },

    requestSync() {
      if (get().snapshot) transport.send({ event: 'sync_request', payload: {} })
    },

    hostConfig(n) {
      transport.send({ event: 'host_config', payload: { aiCount: n } })
    },

    hostStart() {
      playBgm('game')
      sfx.slam()
      transport.send({ event: 'host_start', payload: { fillWithAi: true } })
    },

    sendPhrase(phraseId, targetSeat) {
      transport.send({ event: 'chat_message', payload: { phraseId, targetSeat } })
    },

    vote(choice) {
      const audit = get().snapshot?.audit
      if (!audit) return
      transport.send({ event: 'audit_vote', payload: { auditId: audit.auditId, choice } })
    },

    act(action, targetSeat) {
      transport.send({ event: 'player_action', payload: { action, targetSeat } })
      set({ selectTarget: null })
    },

    useItem(item, targetSeat, swapIndex) {
      transport.send({ event: 'use_item', payload: { itemType: item, targetSeat, swapIndex } })
      set({ selectTarget: null })
    },

    accuse(targetSeat) {
      transport.send({ event: 'accuse_ai', payload: { targetSeat } })
      set({ selectTarget: null })
    },

    setSelectTarget(t) {
      set({ selectTarget: t })
    },

    clearAccuse() {
      set((st) => ({ fx: { ...st.fx, accuse: null } }))
    },

    clearBanner() {
      set((st) => ({ fx: { ...st.fx, banner: '' } }))
    },

    clearAuditFx() {
      set((st) => ({ fx: { ...st.fx, auditFx: null } }))
    },

    clearError() {
      set({ errorToast: '' })
    },
  }
})

/** 依据 deadline + clockOffset 计算剩余秒数（防手机时钟乱/后台节流） */
export function remainingSeconds(deadline: number, offset: number): number {
  return Math.max(0, Math.ceil((deadline - (Date.now() + offset)) / 1000))
}

export function forgetToken() {
  const roomId = useGame.getState().roomId
  if (roomId) clearToken(roomId)
}
