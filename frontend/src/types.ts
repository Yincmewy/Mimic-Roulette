// ── 协议 v1.0 类型定义（与 接口协议.md + 后端 protocol/ DTO 严格一致）────────
// 字段名 camelCase、事件名 snake_case；后端 Java record 即权威，本文件逐字段对齐。

// ── 枚举 ──────────────────────────────────────────────────────────────────
export type GameState =
  | 'LOBBY'
  | 'ROUND_INTRO'
  | 'PLAYER_TURN'
  | 'ACTION_RESOLVE'
  | 'AUDIT_VOTE'
  | 'ACCUSE_FREEZE'
  | 'GAME_OVER'

export type ItemType = 'peek' | 'swap' | 'double' | 'handcuff'
export type ActionType = 'DRINK_SELF' | 'TOAST_OTHER'
export type DrinkResult = 'safe' | 'poison'
export type Camp = 'human' | 'ai'
export type EndReason = 'all_ai_eliminated' | 'last_human_standing' | 'all_human_eliminated'

/** 预设短句（ChatPhrase 枚举，服务端决定正文） */
export type ChatPhraseId =
  | 'DARE_DRINK'
  | 'TRUST_YOU'
  | 'DOUBT_IT'
  | 'WAIT_AND_SEE'
  | 'YOUR_CALL'
  | 'SAW_THE_CUP'
  | 'ASK_PEEK'
  | 'REMEMBER_TOAST'
  | 'LUCKY_TOAST'

export type AuditChoice = 'TRUST' | 'DOUBT'
export type Role = 'player' | 'screen'

// ── 信封 ──────────────────────────────────────────────────────────────────
export interface ClientEnvelope {
  event: string
  reqId?: string
  payload: unknown
}

export interface ServerEnvelope {
  event: string
  seq?: number
  serverTime?: number
  replyTo?: string
  payload: any
}

// ── REST ──────────────────────────────────────────────────────────────────
export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string } }

export interface CreateRoomData {
  roomId: string
  screenKey: string
  joinUrl: string // {join-base-url}/{roomId}，如 http://host/join/8848
}

export interface RoomInfo {
  roomId: string
  state: GameState
  humanSlots: number
  humanJoined: number
  joinable: boolean
}

/** 随机昵称接口返回，原样作为入座请求体提交 */
export interface NicknameTicket {
  nickname: string
  nameProof: string // 43 位服务端签名
}

export interface JoinData {
  playerToken: string
  seatId: number
  nickname: string
}

// ── 快照 ──────────────────────────────────────────────────────────────────
export interface LobbyInfo {
  humanJoined: number
  humanSlots: number
  aiNicknames?: string[] // 只有大屏能看到预留化名
}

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

export interface ChatOption {
  phraseId: ChatPhraseId
  content: string
  targetSeat: number | null // 非空=只能发给该座位；null=可全桌/可点名
}

export interface KnowledgeEntry {
  round: number
  cupOffset: number
  result: DrinkResult
  via: ItemType
}

export interface YouInfo {
  seatId: number
  items: ItemType[]
  accuseLeft: number
  knowledge: KnowledgeEntry[]
  chatOptions: ChatOption[]
  auditChoice: AuditChoice | null // 仅本人可见：本场对账中自己投的票
}

export interface ChatEntry {
  seatId: number // <0 为系统播报（前端约定）
  phraseId?: ChatPhraseId
  targetSeat?: number
  content: string
  ts: number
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
  aiThoughts: AiThought[] // 最近十条
}

export interface Snapshot {
  roomId: string
  state: GameState
  deadline: number | null
  round: number
  currentTurnSeat: number | null // AUDIT_VOTE 期间为空
  drinks: DrinksSummary
  lobby: LobbyInfo | null // 仅 LOBBY
  seats: SeatPublic[] // LOBBY：玩家只见本人，大屏见全部已入座
  recentChats: ChatEntry[]
  auditEnabled: boolean // 2 真人 + 2 AI 的四人桌为 true
  audit: AuditStartedPayload | null // 对账窗口内携带
  auditCaption: string | null
  auditHistory: AuditResultPayload[]
  you?: YouInfo
  godView?: GodView
  lastEvent?: string
}

// ── 服务端事件 payload ────────────────────────────────────────────────────
export interface StateChangedPayload {
  state: GameState
  deadline: number | null
  currentTurnSeat: number | null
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
  targetSeat?: number // 仅 handcuff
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
  phraseId: ChatPhraseId
  targetSeat?: number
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

/** audit_started：topic 为最近一杯的结算（ActionResultPayload 全量） */
export interface AuditStartedPayload {
  auditId: number
  round: number
  deadline: number
  topic: ActionResultPayload
}

/** audit_result：votes 按座位编号排列（TRUST/DOUBT/ABSTAIN/OUT） */
export interface AuditResultPayload {
  auditId: number
  round: number
  topic: ActionResultPayload
  votes: string[]
  checkedSeats: number[]
  aiCount: number
}

export interface AuditCaptionPayload {
  auditId: number
  text: string
}

export interface SeatPresencePayload {
  seatId: number
  connected: boolean
}

export interface GameOverSeat {
  seatId: number
  nickname: string
  camp: Camp
  alive: boolean
  hp: number
}

export interface Highlight {
  seatId: number
  round: number
  publicChat: string
  innerThought: string
  truth: DrinkResult
}

export interface GameOverPayload {
  winner: Camp
  reason: EndReason
  seats: GameOverSeat[]
  highlights: Highlight[]
}

export interface ErrorPayload {
  code: ErrorCode
  message: string
}

// ── 客户端事件 ────────────────────────────────────────────────────────────
export type ClientEvent =
  | { event: 'host_config'; payload: { aiCount: number } }
  | { event: 'host_start'; payload: { fillWithAi?: boolean } }
  | { event: 'use_item'; payload: { itemType: ItemType; targetSeat?: number; swapIndex?: number } }
  | { event: 'player_action'; payload: { action: ActionType; targetSeat?: number } }
  | { event: 'chat_message'; payload: { phraseId: ChatPhraseId; targetSeat?: number } }
  | { event: 'typing'; payload: { typing: boolean } }
  | { event: 'accuse_ai'; payload: { targetSeat: number } }
  | { event: 'audit_vote'; payload: { auditId: number; choice: AuditChoice } }
  | { event: 'sync_request'; payload: Record<string, never> }
  | { event: 'ping'; payload: Record<string, never> }

// ── 错误码 ────────────────────────────────────────────────────────────────
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'GAME_ALREADY_STARTED'
  | 'NICKNAME_TAKEN'
  | 'INVALID_TOKEN'
  | 'FORBIDDEN'
  | 'INVALID_STATE'
  | 'NOT_YOUR_TURN'
  | 'ITEM_NOT_OWNED'
  | 'INVALID_TARGET'
  | 'ALREADY_DOUBLED'
  | 'ACCUSE_USED'
  | 'ACCUSE_BUSY'
  | 'RATE_LIMITED'
  | 'INVALID_CONFIG'
  | 'INTERNAL_ERROR'

export const ERROR_TEXT: Record<ErrorCode, string> = {
  BAD_REQUEST: '请求参数错误',
  ROOM_NOT_FOUND: '房间不存在',
  ROOM_FULL: '房间已满',
  GAME_ALREADY_STARTED: '游戏已开始',
  NICKNAME_TAKEN: '昵称已被占用',
  INVALID_TOKEN: '身份无效',
  FORBIDDEN: '无权操作',
  INVALID_STATE: '当前阶段不允许该操作',
  NOT_YOUR_TURN: '还没轮到你',
  ITEM_NOT_OWNED: '没有该道具',
  INVALID_TARGET: '目标非法',
  ALREADY_DOUBLED: '这杯已经加倍了',
  ACCUSE_USED: '拍桌机会已用完',
  ACCUSE_BUSY: '已有人在拍桌',
  RATE_LIMITED: '说话太快了',
  INVALID_CONFIG: '房间配置非法',
  INTERNAL_ERROR: '服务器开小差了',
}

/** 预设短句正文（ChatPhrase 枚举，服务端权威） */
export const PHRASE_CONTENT: Record<ChatPhraseId, string> = {
  DARE_DRINK: '别怂，你喝啊？',
  TRUST_YOU: '信你一次',
  DOUBT_IT: '演都不演了',
  WAIT_AND_SEE: '我倒要看看你这么个事',
  YOUR_CALL: '爱信不信',
  SAW_THE_CUP: '刚看过了这杯',
  ASK_PEEK: '偷看完了，敢自己喝吗？',
  REMEMBER_TOAST: '我记住你了，等着',
  LUCKY_TOAST: '纯果汁',
}
