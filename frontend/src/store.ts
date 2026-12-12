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
import { playAccuseSuccessCombo, playBgm, playPresetCategory, sfx, stopBgm } from './audio'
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
// 开发服直连 Java；生产默认沿用页面的主机和端口，由同源入口转发 /ws。
const wsUrl = new URL('/ws', window.location.href)
wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:'
wsUrl.port = import.meta.env.VITE_WS_PORT || (import.meta.env.DEV ? '8080' : wsUrl.port)

export const transport: Transport = USE_MOCK
  ? new MockTransport()
  : new RawWSTransport(wsUrl.href)

export interface FX {
  drink?: { index: number; result: ActionResultPayload }
  redFlash: number
  shake: number
  glitch: number
  accuse: { targetSeat: number; success?: boolean } | null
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
  reconnecting: boolean
  leaveRoom: () => void
  fx: FX
  selectTarget: 'toast' | 'handcuff' | 'swap' | 'accuse' | null

  // 流程
  createRoomAsScreen: (aiCount: number) => Promise<boolean>
  joinAsPlayer: (roomId: string, ticket: NicknameTicket) => Promise<{ ok: boolean; msg?: string }>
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

  function leaveRoom(clearCredentials = true) {
    transport.close()
    stopBgm()
    if (clearCredentials && loadSession()?.roomId === get().roomId) {
      clearToken(get().roomId)
      clearSession()
    }
    set({
      role: null, roomId: '', nickname: '', mySeatId: null, snapshot: null,
      chat: [], gameOver: null, selectTarget: null, reconnecting: false, fx: fxOf({}),
    })
    location.hash = '#/join'
  }

  // 对账结算后服务端会立即发下一回合或换轮提示，两条消息共用浮层。
  function showTurnBanner(banner: string) {
    set({ fx: fxOf({ banner, auditFx: get().fx.auditFx }) })
  }

  transport.setHandlers({
    onSnapshot(s) {
      const previous = get().snapshot
      const changed = previous?.state !== s.state || previous?.currentTurnSeat !== s.currentTurnSeat
      set({
        snapshot: s,
        reconnecting: false,
        mySeatId: s.you?.seatId ?? null,
        selectTarget: changed ? null : get().selectTarget,
        chat: !previous || get().reconnecting || previous.state === 'LOBBY' ? s.recentChats : get().chat,
      })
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
      showTurnBanner(`第 ${p.round} 轮　${p.safe} 杯安全酒，${p.poison} 杯毒酒`)
    },
    onTurnStarted(p) {
      const my = get().mySeatId
      if (p.skipped.includes(my ?? -1)) {
        sfx.slam()
        showTurnBanner('你被手铐铐住，本回合跳过！')
      } else if (p.seatId === my) {
        sfx.pop()
        showTurnBanner(p.extraTurn ? '安全酒！连动一回合' : '轮到你行动了')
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
        swap: `${actor} 调换了酒杯`,
        double: `${actor} 让这杯的伤害加倍`,
        handcuff: `${actor} 用禁酒手铐锁住了 ${p.targetSeat != null ? seatName(get().snapshot!, p.targetSeat) : ''} 的下一次行动`,
      }
      set({ fx: fxOf({ banner: texts[p.itemType] }) })
    },
    onPeekResult(p) {
      set({
        fx: fxOf({
          banner: `你看到的是${p.result === 'poison' ? '毒酒' : '安全酒'}`,
        }),
      })
    },
    onActionResult(p: ActionResultPayload) {
      const s = get().snapshot
      const actor = s ? seatName(s, p.actorSeat) : `${p.actorSeat + 1}号`
      const drinker = s ? seatName(s, p.drinkerSeat) : `${p.drinkerSeat + 1}号`
      // action_result 先于扣杯快照到达，记录刚喝掉的位置以播放送杯动画。
      const drink = s ? { index: s.drinks.total - s.drinks.remaining, result: p } : undefined
      if (p.drinkResult === 'poison') {
        if (get().role === 'screen') playPresetCategory('poison_hit')
        sfx.poison()
        sfx.heartbeat()
        set({
          fx: fxOf({
            drink,
            redFlash: Date.now(),
            shake: Date.now(),
            banner: p.timeout
              ? `${drinker} 超时自饮，生命 −${p.damage}`
              : `${drinker} 喝到毒酒，生命 −${p.damage}${p.doubled ? '（加倍）' : ''}！`,
          }),
        })
      } else {
        sfx.safe()
        set({
          fx: fxOf({
            drink,
            banner:
              p.action === 'DRINK_SELF'
                ? `${actor} 自饮安全果酒${p.extraTurn ? '，再行动一次' : ''}`
                : `${drinker} 喝到安全酒`,
          }),
        })
      }
    },
    onAccuseStarted(p) {
      if (get().role === 'screen') playPresetCategory('accuse_started')
      sfx.freeze()
      set({ fx: fxOf({ accuse: { targetSeat: p.targetSeat }, banner: '拍桌指认！全场冻结 4 秒' }) })
    },
    onAccuseResult(p) {
      if (p.success) {
        if (get().role === 'screen') playAccuseSuccessCombo()
        sfx.alarm()
        set({
          fx: fxOf({ glitch: Date.now(), accuse: { targetSeat: p.targetSeat, success: true }, banner: `${p.targetSeat + 1} 号是 AI，立即出局` }),
        })
      } else {
        if (get().role === 'screen') playPresetCategory('accuse_fail')
        sfx.slam()
        set({
          fx: fxOf({ redFlash: Date.now(), shake: Date.now(), accuse: { targetSeat: p.targetSeat, success: false }, banner: `指认错误，${p.accuserSeat + 1} 号生命 −2` }),
        })
      }
    },
    onChatBroadcast(p) {
      set((st) => ({ chat: [...st.chat.slice(-80), p] }))
      if (p.seatId >= 0) sfx.pop()
    },
    onAuditStarted() {
      sfx.slam()
      set({ fx: fxOf({}) })
    },
    onAuditCaption(p) {
      const snapshot = get().snapshot
      if (snapshot?.audit?.auditId === p.auditId) {
        set({ snapshot: { ...snapshot, auditCaption: p.text } })
      }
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
      if (get().gameOver) return
      if (p.winner === 'human') sfx.victory()
      else sfx.defeat()
      set({ gameOver: p })
    },
    onError(code, message) {
      if (code === 'INVALID_TOKEN') leaveRoom()
      set({ errorToast: message || ERROR_TEXT[code] || code })
    },
    onClose(code) {
      if (code === 4001 || code === 4003) {
        leaveRoom()
        set({ errorToast: '房间已失效，请重新入座' })
      } else if (code === 4002) {
        // 新标签页可能正在使用同一份凭证，保留本地存储。
        leaveRoom(false)
        set({ errorToast: '账号在别处登录，本页已断开' })
      } else {
        set({ reconnecting: true, selectTarget: null })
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
    reconnecting: false,
    leaveRoom: () => leaveRoom(),
    fx: fxOf({}),
    selectTarget: null,

    async createRoomAsScreen(aiCount) {
      const res = await createRoom(aiCount)
      if (!res.ok) {
        set({ errorToast: ERROR_TEXT[res.error.code] })
        return false
      }
      if (get().role) leaveRoom()
      saveToken(res.data.roomId, res.data.screenKey)
      saveSession({ roomId: res.data.roomId, role: 'screen', nickname: '大屏' })
      set({ role: 'screen', roomId: res.data.roomId, nickname: '大屏', mySeatId: null, reconnecting: true })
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
      if (get().role) leaveRoom()
      saveToken(roomId, res.data.playerToken)
      saveSession({ roomId, role: 'player', nickname: res.data.nickname })
      set({ role: 'player', roomId, nickname: res.data.nickname, mySeatId: res.data.seatId, reconnecting: true })
      transport.connect(roomId, res.data.playerToken)
      playBgm('lobby')
      return { ok: true }
    },

    restoreSession() {
      if (get().role) return true
      const session = loadSession()
      if (!session) return false
      const token = loadToken(session.roomId)
      if (!token) return false
      set({ roomId: session.roomId, role: session.role, nickname: session.nickname, reconnecting: true })
      transport.connect(session.roomId, token)
      return true
    },

    requestSync() {
      if (get().snapshot && !get().gameOver) {
        set({ reconnecting: true, selectTarget: null })
        transport.send({ event: 'sync_request', payload: {} })
      }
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
      const snapshot = get().snapshot
      const audit = snapshot?.audit
      if (!audit || !snapshot.you || snapshot.you.auditChoice) return
      transport.send({ event: 'audit_vote', payload: { auditId: audit.auditId, choice } })
      // 真后端锁票只回私有 ack，主动同步本人视角以确认投票。模拟局已主动发快照。
      if (!USE_MOCK) transport.send({ event: 'sync_request', payload: {} })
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
