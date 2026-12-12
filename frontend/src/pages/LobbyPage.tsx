import { useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { useGame } from '../store'
import { A, charOfSeat, CHARACTER_THEME } from '../assets'
import { genMockNickname, USE_MOCK } from '../api'
import { GameTools, Modal, TableMode } from '../components/GameUI'
import ChatPanel from '../components/ChatPanel'

function RoomInvite({ joinUrl }: { joinUrl: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const link = useRef<HTMLSpanElement>(null)
  const [qrFailed, setQrFailed] = useState(false)
  const [copyLabel, setCopyLabel] = useState('复制链接')

  useEffect(() => {
    if (canvas.current) {
      QRCode.toCanvas(canvas.current, joinUrl, {
        errorCorrectionLevel: 'M', scale: 12, margin: 4,
        color: { dark: '#000000', light: '#ffffff' },
      }, (error) => setQrFailed(Boolean(error)))
    }
  }, [joinUrl])

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(joinUrl)
      setCopyLabel('已复制')
    } catch {
      // 普通 HTTP 下没有 Clipboard API，选中屏上的原链接再复制。
      if (link.current) window.getSelection()?.selectAllChildren(link.current)
      setCopyLabel(document.execCommand('copy') ? '已复制' : '请手动复制链接')
    }
  }

  return (
    <div className="invite">
      <div className="invite-title">扫码入座</div>
      <canvas
        ref={canvas}
        role="img"
        aria-label="扫码进入本房间"
        className={qrFailed ? 'hidden' : 'qr-code'}
        style={{ imageRendering: 'pixelated' }}
      />
      {qrFailed && <div className="text-xs">请使用下方入座链接</div>}
      {['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && (
        <div className="invite-note" style={{ color: 'var(--text-dim)' }}>
          手机扫码需要用局域网 IP 或域名打开大屏
        </div>
      )}
      <span ref={link} className="invite-url select-all" style={{ color: 'var(--gold)' }}>
        {joinUrl}
      </span>
      <button type="button" onClick={copyLink} className="btn copy-link" aria-live="polite">
        {copyLabel}
      </button>
    </div>
  )
}


export default function LobbyPage() {
  const roomId = useGame(s => s.roomId)
  const role = useGame(s => s.role)
  const nickname = useGame(s => s.nickname)
  const snapshot = useGame(s => s.snapshot)
  const hostConfig = useGame(s => s.hostConfig)
  const hostStart = useGame(s => s.hostStart)
  const leave = useGame(s => s.leaveRoom)
  const [leaving, setLeaving] = useState(false)
  const screen = role === 'screen'
  const joined = snapshot?.lobby?.humanJoined ?? 0
  const slots = snapshot?.lobby?.humanSlots ?? 2
  const ready = USE_MOCK || joined >= 2
  const seatId = snapshot?.you?.seatId ?? 0
  const reserved = snapshot?.lobby?.aiNicknames
  // 兼容更新前已运行、尚未下发预留化名的房间；聊天和在线状态变化时不重新抽签。
  const fallbackNames = useMemo(() => {
    if (!screen || !roomId || reserved) return []
    const first = genMockNickname(new Set()).nickname
    return [first, genMockNickname(new Set([first])).nickname]
  }, [screen, roomId, reserved])
  const aiNames = reserved ?? fallbackNames

  return (
    <main className="hall">
      <header className="hall-top">
        <button className="btn" onClick={() => setLeaving(true)}>离开</button>
        <h1>房间 <strong>{roomId}</strong></h1>
        <GameTools rules />
      </header>
      {screen ? (
        <div className="host-layout">
          <aside className="panel invite-panel">
            {roomId && <RoomInvite key={roomId} joinUrl={`${location.origin}/join/${roomId}`} />}
            <TableMode count={4 - slots} onChange={hostConfig} joined={joined} />
          </aside>
          <div className="assembly">
            <h2>真人入座　<strong>{joined} / {slots}</strong></h2>
            <div className="lineup">
              {[0, 1, 2, 3].map(i => {
                const seat = snapshot?.seats.find(s => s.seatId === i)
                const occupied = i >= slots || (USE_MOCK ? i < joined : !!seat)
                return <div key={i} className={occupied ? 'present' : 'vacant'}>
                  <img src={A.char(charOfSeat(i))} alt="" />
                  <b>{i >= slots ? aiNames[i - slots] : occupied ? seat?.nickname : '等待入座'}</b>
                </div>
              })}
            </div>
            <div className="waiting-chat panel"><ChatPanel /></div>
            <button className="btn btn-primary start" disabled={!ready} onClick={hostStart}>
              {!ready ? `还差 ${2 - joined} 人开桌` : USE_MOCK && joined < slots ? '演示开桌' : joined < slots ? '开桌，由 AI 补位' : '开桌'}
            </button>
          </div>
        </div>
      ) : (
        <div className="guest-layout">
          <h2>等待房主开桌</h2>
          <div className="guest-portrait">
            <img alt="" src={A.char(charOfSeat(seatId))} />
            <div><b>{nickname}</b><span>{CHARACTER_THEME[charOfSeat(seatId)]}</span></div>
          </div>
          <p>真人已入座 {joined} / {slots}　开桌后重新排座</p>
          <div className="waiting-chat panel"><ChatPanel /></div>
        </div>
      )}
      {leaving && <Modal title="离开房间？" close={() => setLeaving(false)}>
        <div className="entry-form">
          <p>{screen ? '离开后将无法用这台设备开桌。' : '离开后需要重新扫码入座。'}</p>
          <button className="btn btn-primary" onClick={leave}>离开并返回主菜单</button>
        </div>
      </Modal>}
    </main>
  )
}
