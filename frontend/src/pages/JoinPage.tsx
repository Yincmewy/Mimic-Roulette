import { useEffect, useState } from 'react'
import { useGame } from '../store'
import { getRoom, randomNickname } from '../api'
import { A } from '../assets'
import type { NicknameTicket } from '../types'

/** 入口页：玩家抽签入座（服务端发昵称+凭证）/ 大屏房主开房（二维码 + 上帝视角） */
export default function JoinPage({ presetRoomId }: { presetRoomId?: string }) {
  const joinAsPlayer = useGame((s) => s.joinAsPlayer)
  const createRoomAsScreen = useGame((s) => s.createRoomAsScreen)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'player' | 'screen'>(presetRoomId ? 'player' : 'screen')
  const [roomId, setRoomId] = useState(presetRoomId ?? '')
  const [ticket, setTicket] = useState<NicknameTicket | null>(null)
  const [ticketLoading, setTicketLoading] = useState(false)
  const [aiCount, setAiCount] = useState(2) // 玩家规则：默认 2 真人 + 2 AI
  const [err, setErr] = useState('')

  // 深链接带房间号（扫码）→ 自动抽取昵称
  useEffect(() => {
    if (presetRoomId && mode === 'player') void rollTicket(presetRoomId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetRoomId])

  const rollTicket = async (rid: string) => {
    setTicketLoading(true)
    setErr('')
    const res = await randomNickname(rid)
    setTicketLoading(false)
    if (res.ok) setTicket(res.data)
    else setErr(res.error.message)
  }

  const joinPlayer = async () => {
    setErr('')
    const rid = roomId.trim()
    if (!rid) return setErr('请输入 4 位房间号')
    if (!ticket) return setErr('请先抽取昵称')
    const info = await getRoom(rid)
    if (!info.ok) return setErr(info.error.message)
    if (!info.data.joinable) return setErr('房间已满或对局已开始')
    const res = await joinAsPlayer(rid, ticket)
    if (res.ok) {
      location.hash = '#/lobby'
    } else {
      setErr(res.msg ?? '入座失败')
      // 重名时重新抽一个
      if (res.msg?.includes('昵称')) void rollTicket(rid)
    }
  }

  const submit = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  const startScreen = async () => {
    setErr('')
    const ok = await createRoomAsScreen(aiCount)
    if (ok) location.hash = '#/lobby'
    else setErr('开房失败')
  }

  return (
    <div className="h-full flex flex-col items-center justify-center px-8 relative overflow-hidden">
      <div className="relative w-full max-w-sm flex flex-col items-center gap-5">
        <div className="text-center">
          <img
            src={A.animChar('rose', 'idle')}
            alt=""
            draggable={false}
            className="w-[150px] h-[225px] mx-auto mb-2 object-contain drop-shadow-[0_0_24px_rgba(255,46,99,0.4)]"
          />
          <h1 className="text-2xl font-black tracking-widest neon-flicker">拟态酒馆</h1>
          <div className="text-[13px] mt-1 tracking-[0.35em]" style={{ color: 'var(--accent)' }}>
            恶 魔 特 饮
          </div>
        </div>

        {/* 模式切换 */}
        <div className="flex w-full rounded-xl overflow-hidden" style={{ border: '1px solid var(--line)' }}>
          {(
            [
              ['screen', '🖥️ 大屏 / 房主'],
              ['player', '📱 玩家入座'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              className={`flex-1 py-2.5 text-[13px] font-semibold transition-colors ${
                mode === m ? 'text-white' : ''
              }`}
              style={{
                background: mode === m ? 'linear-gradient(135deg,#ff2e63,#c81e4e)' : 'transparent',
                color: mode === m ? '#fff' : 'var(--text-dim)',
              }}
              onClick={() => setMode(m)}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'screen' ? (
          <div className="w-full space-y-3">
            <div className="panel px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px]">AI 拟态客数量</span>
                <div className="flex items-center gap-3">
                  <button className="btn btn-ghost w-9 h-9" onClick={() => setAiCount(Math.max(1, aiCount - 1))}>
                    −
                  </button>
                  <span className="text-lg font-bold tabular-nums w-6 text-center">{aiCount}</span>
                  <button className="btn btn-ghost w-9 h-9" onClick={() => setAiCount(Math.min(2, aiCount + 1))}>
                    +
                  </button>
                </div>
              </div>
              <div className="text-[11px] mt-2" style={{ color: 'var(--text-dim)' }}>
                {aiCount === 2 ? '2 真人 + 2 AI · 开启酒保对账' : '3 真人 + 1 AI · 经典模式'}
              </div>
            </div>
            <button className="btn btn-primary w-full py-3.5 text-base" onClick={() => void submit(startScreen)} disabled={busy}>
              🏮 开一间酒馆（生成二维码）
            </button>
            <div className="text-[10px] leading-relaxed text-center" style={{ color: 'var(--text-dim)' }}>
              开房后展示入座码，开桌自动进入上帝视角<br />玩家手机扫码入座，无法观战（防作弊）
            </div>
          </div>
        ) : (
          <div className="w-full space-y-3">
            <div>
              <div className="text-[11px] mb-1 tracking-widest" style={{ color: 'var(--text-dim)' }}>
                房间号
              </div>
              <input
                className="input text-center tracking-[0.5em] text-lg"
                value={roomId}
                disabled={busy || ticketLoading}
                onChange={(e) => {
                  setRoomId(e.target.value.replace(/\D/g, '').slice(0, 6))
                  setTicket(null) // nameProof 与房号绑定
                }}
                inputMode="numeric"
                placeholder="8848"
              />
            </div>
            <div>
              <div className="text-[11px] mb-1 tracking-widest" style={{ color: 'var(--text-dim)' }}>
                酒保为你起的化名（同房唯一）
              </div>
              <div className="flex gap-2">
                <div className="panel flex-1 px-3 py-2.5 text-center text-[14px] font-semibold truncate">
                  {ticketLoading ? '摇签中…' : ticket?.nickname ?? '——'}
                </div>
                <button
                  className="btn btn-ghost px-3 text-[12px] shrink-0"
                  disabled={!roomId.trim() || ticketLoading || busy}
                  onClick={() => void rollTicket(roomId.trim())}
                >
                  🎲 换一个
                </button>
              </div>
            </div>
            <button className="btn btn-primary w-full py-3.5 text-base" onClick={() => void submit(joinPlayer)} disabled={busy || ticketLoading}>
              🍸 入座开喝
            </button>
            <div className="text-[10px] leading-relaxed text-center" style={{ color: 'var(--text-dim)' }}>
              无需注册 · 纯网页 · 刷新自动回到座位<br />开局后座位将随机重排
            </div>
          </div>
        )}

        {err && <div className="text-[12px] text-center" style={{ color: 'var(--accent)' }}>⚠️ {err}</div>}
      </div>
    </div>
  )
}
