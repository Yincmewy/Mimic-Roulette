// ── REST 层：建房 / 查房 / 入座。Mock 模式下走本地模拟，联调时走真实后端。──
import type { ApiResponse, CreateRoomData, JoinData, RoomInfo } from './types'

/** VITE_USE_MOCK=false 切真实后端（dev 环境 .env.local 或命令行均可） */
export const USE_MOCK = (import.meta.env.VITE_USE_MOCK as string | undefined) !== 'false'
const BASE = '' // 联调走 vite 代理（/api → :8080）；跨域部署时填 'https://host'

/** Mock 房间注册表（与 MockTransport 共享同一房间） */
export const mockRegistry: Record<
  string,
  { aiCount: number; joined: number; started?: boolean; names?: Record<number, string> }
> = {}

let mockRoomCounter = 1000

async function http<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  return (await res.json()) as ApiResponse<T>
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
        joinUrl: `${location.origin}/#/join/${roomId}`,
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
        state: 'LOBBY',
        humanSlots: 3,
        humanJoined: r.joined,
        joinable: !r.started && r.joined < 3,
      },
    }
  }
  return http<RoomInfo>(`/api/rooms/${roomId}`)
}

export async function joinRoom(roomId: string, nickname: string): Promise<ApiResponse<JoinData>> {
  const name = nickname.trim().slice(0, 8)
  if (!name) return { ok: false, error: { code: 'BAD_REQUEST', message: '昵称不能为空' } }
  if (USE_MOCK) {
    const r = mockRegistry[roomId]
    if (!r) return { ok: false, error: { code: 'ROOM_NOT_FOUND', message: '房间不存在' } }
    if (r.joined >= 3) return { ok: false, error: { code: 'ROOM_FULL', message: '房间已满' } }
    if (r.started) return { ok: false, error: { code: 'GAME_ALREADY_STARTED', message: '对局已开始' } }
    const seatId = r.joined
    r.joined++
    r.names = r.names ?? {}
    r.names[seatId] = name
    return {
      ok: true,
      data: { playerToken: `p_mock_${roomId}_${seatId}`, seatId },
    }
  }
  return http<JoinData>(`/api/rooms/${roomId}/join`, {
    method: 'POST',
    body: JSON.stringify({ nickname: name }),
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
