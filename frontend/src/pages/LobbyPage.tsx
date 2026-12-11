import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { useGame } from '../store'
import { A, charOfSeat, CHARACTER_THEME } from '../assets'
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
    <div className="panel px-4 py-3 mb-4 text-center">
      <div className="text-sm mb-2">扫码入座</div>
      <canvas
        ref={canvas}
        role="img"
        aria-label="扫码进入本房间"
        className={qrFailed ? 'hidden' : 'block mx-auto mb-2 w-48! max-w-full h-auto! bg-white p-3'}
        style={{ imageRendering: 'pixelated' }}
      />
      {qrFailed && <div className="text-xs">请使用下方入座链接</div>}
      {['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && (
        <div className="text-xs mb-1" style={{ color: 'var(--text-dim)' }}>
          局域网/公网扫码请用局域网 IP 或域名访问大屏
        </div>
      )}
      <span ref={link} className="text-sm break-all select-all" style={{ color: 'var(--gold)' }}>
        {joinUrl}
      </span>
      <button type="button" onClick={copyLink} className="btn btn-ghost ml-2 px-2 py-1 text-xs" aria-live="polite">
        {copyLabel}
      </button>
    </div>
  )
}

/** 大厅：房主（screen）看全部入座 + 二维码 + AI 数量；玩家只看到自己，等待开桌 */
export default function LobbyPage() {
  const roomId = useGame((s) => s.roomId)
  const role = useGame((s) => s.role)
  const nickname = useGame((s) => s.nickname)
  const snapshot = useGame((s) => s.snapshot)
  const hostConfig = useGame((s) => s.hostConfig)
  const hostStart = useGame((s) => s.hostStart)
  const [aiCount, setAiCount] = useState(2)

  const isScreen = role === 'screen'
  const lobby = snapshot?.lobby
  const joinUrl = `${location.origin}/join/${roomId}`
  const humanJoined = lobby?.humanJoined ?? 0
  const humanSlots = lobby?.humanSlots ?? 2

  return (
    <div className={`h-full flex flex-col px-6 py-5 max-w-md mx-auto ${isScreen ? 'overflow-y-auto' : ''}`}>
      <div className="text-center mb-5">
        <div className="text-[11px] tracking-[0.4em]" style={{ color: 'var(--text-dim)' }}>
          房间 {roomId}
        </div>
        <h2 className="text-xl font-black mt-1">{isScreen ? '酒馆已开张' : '等待开桌'}</h2>
        <div className="text-[12px] mt-1" style={{ color: 'var(--text-dim)' }}>
          {isScreen
            ? `真人 ${humanJoined}/${humanSlots} 已入座 · 凑齐 4 人开桌`
            : `${nickname} 已入座 · 等房主开桌`}
        </div>
      </div>

      {isScreen ? (
        <>
          {roomId && <RoomInvite key={roomId} joinUrl={joinUrl} />}

          <div className="grid grid-cols-2 gap-3 mb-5">
            {(snapshot?.seats ?? []).map((seat) => (
              <div key={seat.seatId} className="panel px-3 py-3 text-center">
                <div className="relative w-[56px] h-[70px] mx-auto mb-1.5 overflow-hidden flex items-center justify-center bg-black/40">
                  <img
                    src={A.char(charOfSeat(seat.seatId))}
                    alt=""
                    draggable={false}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="text-[13px] font-bold truncate">
                  {seat.seatId + 1}号 · {seat.nickname}
                </div>
                <div className="text-[10px] mt-0.5" style={{ color: 'var(--gold)' }}>
                  {CHARACTER_THEME[charOfSeat(seat.seatId)]}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          {/* 玩家：只显示自己的座位卡 */}
          {(snapshot?.seats ?? []).map((seat) => (
            <div key={seat.seatId} className="panel px-4 py-4 text-center mb-5">
              <div className="relative w-[64px] h-[80px] mx-auto mb-1.5 overflow-hidden flex items-center justify-center bg-black/40">
                <img src={A.char(charOfSeat(seat.seatId))} alt="" draggable={false} className="w-full h-full object-cover" />
              </div>
              <div className="text-[15px] font-bold">
                {seat.seatId + 1}号 · {seat.nickname}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--gold)' }}>
                {CHARACTER_THEME[charOfSeat(seat.seatId)]}
              </div>
            </div>
          ))}
          <div className="panel px-4 py-3 text-center text-[13px] mb-5" style={{ color: 'var(--text-dim)' }}>
            🍸 等待房主宣布"明牌配比，暗序转盘"…
          </div>
        </>
      )}

      {/* 大厅发言（预设短句·不点名） */}
      <div className={`flex-1 mb-3 ${isScreen ? 'min-h-20' : 'min-h-0'}`}>
        <ChatPanel />
      </div>

      {isScreen ? (
        <div className="space-y-2">
          <div className="panel px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px]">AI 拟态客数量</span>
              <div className="flex items-center gap-3">
                <button
                  className="btn btn-ghost w-9 h-9"
                  onClick={() => {
                    const n = Math.max(1, aiCount - 1)
                    setAiCount(n)
                    hostConfig(n)
                  }}
                >
                  −
                </button>
                <span className="text-lg font-bold tabular-nums w-6 text-center">{aiCount}</span>
                <button
                  className="btn btn-ghost w-9 h-9"
                  onClick={() => {
                    const n = Math.min(2, aiCount + 1)
                    setAiCount(n)
                    hostConfig(n)
                  }}
                >
                  +
                </button>
              </div>
            </div>
            <div className="text-[11px] mt-2" style={{ color: 'var(--text-dim)' }}>
              {aiCount === 2
                ? '2 真人 + 2 AI · 开局后每 2 杯触发酒保对账'
                : '3 真人 + 1 AI · 经典模式（无对账）'}
              {' · '}不足 4 人时由 AI 补位
            </div>
          </div>
          <button className="btn btn-primary w-full py-3.5 text-base" onClick={hostStart}>
            🎲 开桌 · 第一轮
          </button>
          <button className="btn btn-ghost w-full py-2.5 text-sm" onClick={() => (location.hash = '#/screen')}>
            👁️ 切换上帝观战视角
          </button>
        </div>
      ) : null}
    </div>
  )
}
