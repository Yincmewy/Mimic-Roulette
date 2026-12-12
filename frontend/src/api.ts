// ── REST 层：建房 / 查房 / 抽昵称 / 入座。Mock 模式下走本地模拟，联调时走真实后端。──
import type { ApiResponse, CreateRoomData, JoinData, NicknameTicket, RoomInfo } from './types'

/** VITE_USE_MOCK=false 切真实后端（dev 环境 .env.local 或命令行均可） */
export const USE_MOCK = (import.meta.env.VITE_USE_MOCK as string | undefined) !== 'false'
const BASE = '' // 联调走 vite 代理（/api → :8080）；跨域部署时填 'https://host'

/** Mock 房间注册表（与 MockTransport 共享同一房间） */
export const mockRegistry: Record<
  string,
  {
    aiCount: number
    joined: number
    started?: boolean
    names?: Record<number, string>
  }
> = {}

let mockRoomCounter = 1000

async function http<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(BASE + path, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
    return await res.json() as ApiResponse<T>
  } catch (error) {
    // 断网或网关返回 HTML 时，让建房、抽签、入座按钮都能恢复。
    if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error
    return { ok: false, error: { code: 'INTERNAL_ERROR', message: '连接失败，请稍后重试' } }
  }
}

export async function createRoom(aiCount: number): Promise<ApiResponse<CreateRoomData>> {
  if (USE_MOCK) {
    const roomId = String(mockRoomCounter++)
    mockRegistry[roomId] = { aiCount, joined: 0 }
    return {
      ok: true,
      data: {
        roomId,
        screenKey: `s_mock_${roomId}`,
        joinUrl: `${location.origin}/join/${roomId}`,
      },
    }
  }
  return http<CreateRoomData>('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({ aiCount }),
  })
}

export async function getRoom(roomId: string): Promise<ApiResponse<RoomInfo>> {
  if (USE_MOCK) {
    const r = mockRegistry[roomId]
    if (!r) return { ok: false, error: { code: 'ROOM_NOT_FOUND', message: '房间不存在' } }
    return {
      ok: true,
      data: {
        roomId,
        state: r.started ? 'PLAYER_TURN' : 'LOBBY',
        humanSlots: 4 - r.aiCount,
        humanJoined: r.joined,
        joinable: !r.started && r.joined < 4 - r.aiCount,
      },
    }
  }
  return http<RoomInfo>(`/api/rooms/${roomId}`)
}

// ── 昵称抽签（协议 2.3：先抽签名昵称，再原样提交入座）────────────────────
const ADJ = ['狂笑的', '神秘的', '微醺的', '熬夜的', '清醒的', '迷路的', '假装的', '摇滚的']
const NOUN = ['蛇', '猫头鹰', '狐狸', '树懒', '乌鸦', '水獭', '野猫', '企鹅']
const VERB = ['写散文', '数星星', '调鸡尾酒', '算概率', '看热闹', '熬大夜', '打节拍', '装无辜']

function randomOf<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

export function genMockNickname(used: Set<string>): NicknameTicket {
  let nickname = ''
  for (let i = 0; i < 30; i++) {
    const cand = `${randomOf(ADJ)}${randomOf(NOUN)}${randomOf(VERB)}`
    if (!used.has(cand)) {
      nickname = cand
      break
    }
  }
  if (!nickname) nickname = `${randomOf(ADJ)}${randomOf(NOUN)}${randomOf(VERB)}`
  return { nickname, nameProof: 'p'.repeat(43) }
}

export async function randomNickname(roomId: string): Promise<ApiResponse<NicknameTicket>> {
  if (USE_MOCK) {
    const r = mockRegistry[roomId]
    if (!r) return { ok: false, error: { code: 'ROOM_NOT_FOUND', message: '房间不存在' } }
    return { ok: true, data: genMockNickname(new Set(Object.values(r.names ?? {}))) }
  }
  return http<NicknameTicket>(`/api/rooms/${roomId}/nicknames/random`, { method: 'POST' })
}

export async function joinRoom(
  roomId: string,
  ticket: NicknameTicket,
): Promise<ApiResponse<JoinData>> {
  if (USE_MOCK) {
    const r = mockRegistry[roomId]
    if (!r) return { ok: false, error: { code: 'ROOM_NOT_FOUND', message: '房间不存在' } }
    if (r.joined >= 4 - r.aiCount) return { ok: false, error: { code: 'ROOM_FULL', message: '房间已满' } }
    if (r.started) return { ok: false, error: { code: 'GAME_ALREADY_STARTED', message: '游戏已开始' } }
    const nickname = ticket.nickname.trim().slice(0, 12)
    const taken = Object.values(r.names ?? {}).includes(nickname)
    if (taken) return { ok: false, error: { code: 'NICKNAME_TAKEN', message: '昵称已被占用' } }
    const seatId = randomOf([0, 1, 2, 3].filter((id) => r.names?.[id] == null))
    r.joined++
    r.names = r.names ?? {}
    r.names[seatId] = nickname
    return {
      ok: true,
      data: { playerToken: `p_mock_${roomId}_${seatId}`, seatId, nickname },
    }
  }
  return http<JoinData>(`/api/rooms/${roomId}/join`, {
    method: 'POST',
    body: JSON.stringify(ticket),
  })
}

/** token 本地持久化（键 mimic:{roomId}，刷新/重连自动复用） */
export function saveToken(roomId: string, token: string) {
  localStorage.setItem(`mimic:${roomId}`, token)
}
export function loadToken(roomId: string): string | null {
  return localStorage.getItem(`mimic:${roomId}`)
}
export function clearToken(roomId: string) {
  localStorage.removeItem(`mimic:${roomId}`)
}

/** 会话（roomId + 角色）持久化：刷新页面自动重连同一座位 */
export interface Session {
  roomId: string
  role: 'player' | 'screen'
  nickname: string
}
const SESSION_KEY = 'mimic:session'

export function saveSession(s: Session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(s))
}
export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Session
    if (!s.roomId || (s.role !== 'player' && s.role !== 'screen')) return null
    return s
  } catch {
    return null
  }
}
export function clearSession() {
  localStorage.removeItem(SESSION_KEY)
}
