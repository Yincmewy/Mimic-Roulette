import { useEffect, useRef, useState } from 'react'
import { useGame } from '../store'

/** 聊天室：chat_broadcast 累积 + 系统播报 + "正在输入中..." */
export default function ChatPanel({ onType }: { onType?: (v: string) => void }) {
  const chat = useGame((s) => s.chat)
  const snapshot = useGame((s) => s.snapshot)
  const mySeatId = useGame((s) => s.mySeatId)
  const sendChat = useGame((s) => s.sendChat)
  const [text, setText] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const seatName = (seatId: number) =>
    snapshot?.seats.find((s) => s.seatId === seatId)?.nickname ?? `${seatId + 1}号`

  // 死者禁言（协议 5.5 P0）；大屏观察位无发言权（非座位）
  const mySeat = snapshot?.seats.find((s) => s.seatId === mySeatId)
  const meAlive = mySeat ? mySeat.alive : false
  const placeholder =
    mySeatId == null
      ? '大屏观察位 · 无发言权'
      : meAlive
        ? '说点什么…（可骗人，40 字内）'
        : '你已淘汰，观战中（禁言）'

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [chat])

  const submit = () => {
    if (!text.trim()) return
    sendChat(text.trim())
    setText('')
  }

  return (
    <div className="panel flex flex-col h-full">
      <div ref={scrollRef} className="chat-scroll flex-1 overflow-y-auto px-3 py-2 space-y-1.5">
        {chat.map((m, i) =>
          m.seatId < 0 ? (
            <div key={m.ts + i} className="text-[11px] text-center leading-snug" style={{ color: 'var(--gold)' }}>
              ⚡ {m.content}
            </div>
          ) : (
            <div key={m.ts + i} className="text-[12px] leading-snug">
              <span style={{ color: 'var(--violet)' }}>{seatName(m.seatId)}：</span>
              <span style={{ color: 'var(--text)' }}>{m.content}</span>
            </div>
          ),
        )}
        {(snapshot?.seats ?? []).filter((s) => s.isTyping).length > 0 && (
          <div className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
            {snapshot!.seats.filter((s) => s.isTyping).map((s) => s.nickname).join('、')} 正在输入
            <span className="typing-dot inline-block w-1 h-1 ml-1 rounded-full" style={{ background: 'var(--accent)' }} />
          </div>
        )}
      </div>
      <div className="flex gap-2 p-2 border-t" style={{ borderColor: 'var(--line)' }}>
        <input
          className="input flex-1 !py-2 !text-[13px]"
          placeholder={meAlive ? '说点什么…（可骗人，40 字内）' : '你已淘汰，观战中（禁言）'}
          value={text}
          disabled={!meAlive}
          onChange={(e) => {
            setText(e.target.value.slice(0, 40))
            onType?.(e.target.value)
          }}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          maxLength={40}
        />
        <button className="btn btn-primary px-3 text-[13px]" onClick={submit} disabled={!meAlive}>
          发送
        </button>
      </div>
    </div>
  )
}
