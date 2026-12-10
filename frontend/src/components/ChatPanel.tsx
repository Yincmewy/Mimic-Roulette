import { useEffect, useRef, useState } from 'react'
import { useGame } from '../store'
import type { ChatPhraseId } from '../types'

/** 聊天室：预设短句点选（协议 5.5），可点名目标；带目标短句直接发送 */
export default function ChatPanel() {
  const chat = useGame((s) => s.chat)
  const snapshot = useGame((s) => s.snapshot)
  const mySeatId = useGame((s) => s.mySeatId)
  const sendPhrase = useGame((s) => s.sendPhrase)
  const [pendingPhrase, setPendingPhrase] = useState<ChatPhraseId | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const seatName = (seatId: number) =>
    snapshot?.seats.find((s) => s.seatId === seatId)?.nickname ?? `${seatId + 1}号`

  const mySeat = snapshot?.seats.find((s) => s.seatId === mySeatId)
  const meAlive = mySeat ? mySeat.alive : false
  const options = snapshot?.you?.chatOptions ?? []
  const inLobby = snapshot?.state === 'LOBBY'

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [chat])

  const pick = (phraseId: ChatPhraseId, presetTarget: number | null) => {
    if (presetTarget != null) {
      sendPhrase(phraseId, presetTarget)
      return
    }
    if (inLobby) {
      sendPhrase(phraseId) // 大厅仅不点名发言
      return
    }
    setPendingPhrase(pendingPhrase === phraseId ? null : phraseId)
  }

  const targets =
    pendingPhrase != null
      ? [
          { seatId: -1, label: '📣 全桌' },
          ...(snapshot?.seats ?? [])
            .filter((s) => s.alive && s.seatId !== mySeatId)
            .map((s) => ({ seatId: s.seatId, label: `${s.seatId + 1}号 ${s.nickname}` })),
        ]
      : []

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
              {m.targetSeat != null && m.targetSeat >= 0 && (
                <span className="ml-1 text-[10px]" style={{ color: 'var(--accent)' }}>
                  → {m.targetSeat + 1}号
                </span>
              )}
            </div>
          ),
        )}
      </div>

      {/* 预设短句面板 */}
      {mySeatId != null && meAlive && options.length > 0 && (
        <div className="border-t px-2 py-2 space-y-1.5" style={{ borderColor: 'var(--line)' }}>
          {pendingPhrase != null && (
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-[10px]" style={{ color: 'var(--gold)' }}>
                发给：
              </span>
              {targets.map((t) => (
                <button
                  key={t.seatId}
                  className="btn btn-ghost !py-1 px-2 text-[11px]"
                  onClick={() => {
                    sendPhrase(pendingPhrase, t.seatId >= 0 ? t.seatId : undefined)
                    setPendingPhrase(null)
                  }}
                >
                  {t.label}
                </button>
              ))}
              <button
                className="text-[10px] underline"
                style={{ color: 'var(--text-dim)' }}
                onClick={() => setPendingPhrase(null)}
              >
                取消
              </button>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {options.map((o) => (
              <button
                key={o.phraseId}
                className={`btn btn-ghost !py-1 px-2 text-[11px] ${pendingPhrase === o.phraseId ? '!brightness-125' : ''}`}
                onClick={() => pick(o.phraseId, o.targetSeat)}
                title={o.targetSeat != null ? `只能发给 ${o.targetSeat + 1}号` : inLobby ? '大厅发言' : '可点名'}
              >
                {o.content}
                {o.targetSeat != null && (
                  <span className="ml-1" style={{ color: 'var(--accent)' }}>
                    →{o.targetSeat + 1}号
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
      {mySeatId == null && (
        <div className="border-t px-3 py-2 text-[11px] text-center" style={{ borderColor: 'var(--line)', color: 'var(--text-dim)' }}>
          大屏观察位 · 无发言权
        </div>
      )}
      {mySeatId != null && !meAlive && (
        <div className="border-t px-3 py-2 text-[11px] text-center" style={{ borderColor: 'var(--line)', color: 'var(--text-dim)' }}>
          你已淘汰，观战中（禁言）
        </div>
      )}
    </div>
  )
}
