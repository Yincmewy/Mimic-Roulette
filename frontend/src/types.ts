// ── 接口协议 v1.0（与后端 接口协议.md 严格一致，camelCase 字段名）────────────
// 服务端权威：客户端只发意图；一切结果以服务端广播为准。

export type Role = 'player' | 'screen'
export type GameState =
  | 'LOBBY'
  | 'ROUND_INTRO'
  | 'PLAYER_TURN'
  | 'ACTION_RESOLVE'
  | 'ACCUSE_FREEZE'
  | 'GAME_OVER'
export type ItemType = 'peek' | 'swap' | 'double' | 'handcuff'
export type ActionType = 'DRINK_SELF' | 'TOAST_OTHER'
export type DrinkResult = 'safe' | 'poison'
export type Camp = 'human' | 'ai'
export type EndReason = 'all_ai_eliminated' | 'last_human_standing' | 'all_human_eliminated'
export type ErrorCode =
  | 'BAD_REQUEST' | 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'GAME_ALREADY_STARTED'
  | 'NICKNAME_TAKEN' | 'INVALID_TOKEN' | 'FORBIDDEN' | 'INVALID_STATE'
  | 'NOT_YOUR_TURN' | 'ITEM_NOT_OWNED' | 'INVALID_TARGET' | 'ALREADY_DOUBLED'
  | 'ACCUSE_USED' | 'ACCUSE_BUSY' | 'RATE_LIMITED' | 'INVALID_CONFIG'

// ── 信封 ────────────────────────────────────────────────────────────────────
export interface ClientEnvelope {
  event: string
  reqId?: string
  payload?: unknown
}

export interface ServerEnvelope {
  event: string
  seq?: number          // 房间级单调递增序号（广播类事件携带）
  serverTime?: number   // 服务端发送时刻，用于算 clockOffset
  replyTo?: string      // 仅 ack / error 携带
  payload?: any
}

// ── 快照 ────────────────────────────────────────────────────────────────────
export interface DrinksSummary {
  total: number
  remaining: number
  safeLeft: number
  poisonLeft: number
  currentDoubled: boolean
}

export interface SeatPublic {
  seatId: number
  nickname: string
  hp: number
  maxHp: number
  alive: boolean
  connected: boolean
  itemCount: number
  handcuffed: boolean
  accuseUsed: boolean
  isTyping: boolean
  revealed: Camp | null
}

export interface KnowledgeEntry {
  round: number
  cupOffset: number
  result: DrinkResult
  via: string
}

export interface YouInfo {
  seatId: number
  items: ItemType[]
  accuseLeft: number
  knowledge: KnowledgeEntry[]
}

export interface AiThought {
  seatId: number
  text: string
  ts: number
}

export interface GodView {
  drinksQueue: DrinkResult[]
  camps: Record<string, Camp>
  seatItems: Record<string, ItemType[]>
  aiThoughts: AiThought[]
}

export interface ChatEntry {
  seatId: number
  content: string
  ts: number
}

export interface Snapshot {
  roomId: string
  state: GameState
  deadline: number
  round: number
  currentTurnSeat: number
  drinks: DrinksSummary
  seats: SeatPublic[]
  recentChats: ChatEntry[]
  you?: YouInfo
  godView?: GodView
  lastEvent?: string
}

// ── 服务端事件 payload ───────────────────────────────────────────────────────
export interface StateChangedPayload {
  state: GameState
  deadline: number
  currentTurnSeat: number
}
export interface RoundStartedPayload {
  round: number
  total: number
  safe: number
  poison: number
  dealt: Record<string, number>
}
export interface TurnStartedPayload {
  seatId: number
  deadline: number
  extraTurn: boolean
  skipped: number[]
}
export interface ItemUsedPayload {
  actorSeat: number
  itemType: ItemType
  targetSeat?: number
}
export interface PeekResultPayload {
  cupOffset: number
  result: DrinkResult
}
export interface ActionResultPayload {
  actorSeat: number
  action: ActionType
  drinkerSeat: number
  drinkResult: DrinkResult
  doubled: boolean
  damage: number
  hpAfter: number
  eliminated: boolean
  extraTurn: boolean
  drawnItem: boolean
  timeout: boolean
}
export interface AccuseStartedPayload {
  accuserSeat: number
  targetSeat: number
  deadline: number
}
export interface AccuseResultPayload {
  accuserSeat: number
  targetSeat: number
  success: boolean
  targetCamp: Camp
  accuserHpAfter: number
  targetEliminated: boolean
  accuserEliminated: boolean
}
export interface ChatBroadcastPayload {
  seatId: number
  content: string
  ts: number
}
export interface TypingChangedPayload {
  seatId: number
  typing: boolean
}
export interface AiThoughtPayload {
  seatId: number
  text: string
  ts: number
}
export interface SeatPresencePayload {
  seatId: number
  connected: boolean
}
export interface GameOverHighlight {
  seatId: number
  round: number
  publicChat: string
  innerThought: string
  truth: DrinkResult
}
export interface GameOverPayload {
  winner: Camp
  reason: EndReason
  seats: { seatId: number; nickname: string; camp: Camp; alive: boolean; hp: number }[]
  highlights: GameOverHighlight[]
}
export interface ErrorPayload {
  code: ErrorCode
  message: string
}

// ── 客户端事件 payload ───────────────────────────────────────────────────────
export type ClientEvent =
  | { event: 'host_config'; payload: { aiCount: number } }
  | { event: 'host_start'; payload: { fillWithAi?: boolean } }
  | { event: 'use_item'; payload: { itemType: ItemType; targetSeat?: number; swapIndex?: number } }
  | { event: 'player_action'; payload: { action: ActionType; targetSeat?: number } }
  | { event: 'chat_message'; payload: { content: string } }
  | { event: 'typing'; payload: { typing: boolean } }
  | { event: 'accuse_ai'; payload: { targetSeat: number } }
  | { event: 'sync_request'; payload: Record<string, never> }
  | { event: 'ping'; payload: Record<string, never> }

// ── REST ─────────────────────────────────────────────────────────────────────
export interface ApiOk<T> {
  ok: true
  data: T
}
export interface ApiErr {
  ok: false
  error: { code: ErrorCode; message: string }
}
export type ApiResponse<T> = ApiOk<T> | ApiErr

export interface CreateRoomData {
  roomId: string
  screenKey: string
  joinUrl: string
}
export interface RoomInfo {
  roomId: string
  state: GameState
  humanSlots: number
  humanJoined: number
  joinable: boolean
}
export interface JoinData {
  playerToken: string
  seatId: number
}

/** 错误码 → 中文提示 */
export const ERROR_TEXT: Record<ErrorCode, string> = {
  BAD_REQUEST: '请求格式有误',
  ROOM_NOT_FOUND: '房间不存在或已解散',
  ROOM_FULL: '房间已满',
  GAME_ALREADY_STARTED: '对局已开始，无法入座',
  NICKNAME_TAKEN: '昵称已被占用',
  INVALID_TOKEN: '身份失效，请重新扫码',
  FORBIDDEN: '无权执行该操作',
  INVALID_STATE: '当前状态不允许该操作',
  NOT_YOUR_TURN: '还没轮到你',
  ITEM_NOT_OWNED: '你没有这个道具',
  INVALID_TARGET: '目标无效',
  ALREADY_DOUBLED: '当前杯已加倍',
  ACCUSE_USED: '指认次数已用完',
  ACCUSE_BUSY: '已有其他指认在结算',
  RATE_LIMITED: '发言太快了',
  INVALID_CONFIG: '配置不合法',
}
