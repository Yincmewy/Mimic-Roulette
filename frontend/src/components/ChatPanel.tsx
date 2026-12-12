import { useEffect, useRef, useState } from 'react'
import { useGame } from '../store'
import type { ChatPhraseId } from '../types'
import { Modal } from './GameUI'
import { Pixel } from './PixelArt'

export default function ChatPanel() {
  const chat = useGame(s => s.chat)
  const snapshot = useGame(s => s.snapshot)
  const mySeatId = useGame(s => s.mySeatId)
  const sendPhrase = useGame(s => s.sendPhrase)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<ChatPhraseId | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const mySeat = snapshot?.seats.find(s => s.seatId === mySeatId)
  const options = snapshot?.you?.chatOptions ?? []
  const inLobby = snapshot?.state === 'LOBBY'

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [chat])

  function close() {
    setOpen(false)
    setPending(null)
  }

  function send(phrase: ChatPhraseId, target?: number) {
    sendPhrase(phrase, target)
    close()
  }

  return (
    <section className="chat-box">
      <div ref={log} role="log" aria-label="酒桌消息" className="chat-log">
        {chat.length === 0 && <p className="muted">还没人发言</p>}
        {chat.map((m, i) => {
          const name = snapshot?.seats.find(s => s.seatId === m.seatId)?.nickname
          return m.seatId < 0 ? <p key={i} className="notice">{m.content}</p> : (
            <p key={i}><b>{name ?? `${m.seatId + 1} 号`}</b>
              {m.targetSeat != null && m.targetSeat >= 0 && <span> 对 {m.targetSeat + 1} 号</span>}
              {'　'}{m.content}
            </p>
          )
        })}
      </div>
      {mySeat?.alive && options.length > 0 && (
        <button className="btn say" onClick={() => setOpen(true)}><Pixel name="chat" />发言</button>
      )}
      {mySeat && !mySeat.alive && <span className="muted">已出局</span>}
      {open && mySeat?.alive && <Modal title={pending ? '说给谁听？' : '选一句发言'} close={close}>
        <div className="phrase-list">
          {pending ? (
            <>
              <button className="btn btn-primary" onClick={() => send(pending)}>全桌</button>
              {snapshot?.seats.filter(s => s.alive && s.seatId !== mySeatId).map(s => (
                <button className="btn" key={s.seatId} onClick={() => send(pending, s.seatId)}>
                  {s.seatId + 1} 号　{s.nickname}
                </button>
              ))}
              <button className="btn" onClick={() => setPending(null)}>重新选句</button>
            </>
          ) : options.map(o => (
            <button className="btn" key={o.phraseId + String(o.targetSeat)}
              onClick={() => inLobby || o.targetSeat != null ? send(o.phraseId, o.targetSeat ?? undefined) : setPending(o.phraseId)}>
              {o.targetSeat != null && <span>对 {o.targetSeat + 1} 号</span>}
              {o.content}
            </button>
          ))}
        </div>
      </Modal>}
    </section>
  )
}
