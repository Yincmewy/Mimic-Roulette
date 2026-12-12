import { useEffect, useRef, useState } from 'react'
import { useGame } from '../store'
import { getRoom, randomNickname } from '../api'
import { A, CHARACTERS, CHARACTER_THEME } from '../assets'
import { getAudioState, sfx, unlockAudio } from '../audio'
import type { NicknameTicket } from '../types'
import { GameTools, Modal, Rules, TableMode, useReducedMotion } from '../components/GameUI'
import { Pixel, TavernLogo } from '../components/PixelArt'

const menu = [
  ['screen', 'glass', '创建房间'],
  ['player', 'enter', '加入房间'],
  ['rules', 'book', '玩法说明'],
] as const

function Bar() {
  const [index, setIndex] = useState(0)
  const reduced = useReducedMotion()
  const current = CHARACTERS[index]
  const shift = (step: number) => {
    setIndex(i => (i + CHARACTERS.length + step) % CHARACTERS.length)
    if (getAudioState().unlocked) sfx.ice()
  }
  return (
    <div className="bar">
      <img className="bar-host" draggable={false} key={current}
        src={reduced ? A.char(current) : A.animChar(current, 'idle')} alt="" />
      <div className="house-drink">
        <button aria-label="上一位酒保" onClick={() => shift(-1)}><Pixel name="next" /></button>
        <span aria-live="polite">{CHARACTER_THEME[current]}</span>
        <button aria-label="下一位酒保" onClick={() => shift(1)}><Pixel name="next" /></button>
      </div>
    </div>
  )
}

export default function JoinPage({ presetRoomId }: { presetRoomId?: string }) {
  const nav = useRef<HTMLElement>(null)
  const joinAsPlayer = useGame(s => s.joinAsPlayer)
  const createRoomAsScreen = useGame(s => s.createRoomAsScreen)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<typeof menu[number][0] | null>(presetRoomId ? 'player' : null)
  const [roomId, setRoomId] = useState(presetRoomId ?? '')
  const [ticket, setTicket] = useState<NicknameTicket | null>(null)
  const [ticketLoading, setTicketLoading] = useState(false)
  const [aiCount, setAiCount] = useState(2)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (mode) return
    function move(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
      const buttons = Array.from(nav.current?.querySelectorAll('button') ?? [])
      if (!buttons.length) return
      e.preventDefault()
      const index = buttons.findIndex(button => button === document.activeElement)
      const step = e.key === 'ArrowUp' ? -1 : 1
      buttons[index < 0 ? 0 : (index + step + buttons.length) % buttons.length].focus()
    }
    window.addEventListener('keydown', move)
    return () => window.removeEventListener('keydown', move)
  }, [mode])

  const rollTicket = async (rid: string) => {
    setTicketLoading(true)
    setErr('')
    const res = await randomNickname(rid)
    setTicketLoading(false)
    if (res.ok) setTicket(res.data)
    else setErr(res.error.message)
  }

  // 扫码入座时直接领取与本房间绑定的化名。
  useEffect(() => {
    if (!presetRoomId) return
    const timer = window.setTimeout(() => void rollTicket(presetRoomId), 0)
    return () => window.clearTimeout(timer)
  }, [presetRoomId])

  const joinPlayer = async () => {
    if (!/^\d{4}$/.test(roomId)) return setErr('请输入 4 位房间号')
    if (!ticket) return rollTicket(roomId)
    const info = await getRoom(roomId)
    if (!info.ok) return setErr(info.error.message)
    if (!info.data.joinable) return setErr('房间已满或对局已开始')
    const res = await joinAsPlayer(roomId, ticket)
    if (res.ok) location.hash = '#/lobby'
    else if (res.msg?.includes('昵称')) await rollTicket(roomId)
    else setErr(res.msg ?? '入座失败')
  }

  const submit = async () => {
    if (busy || ticketLoading) return
    if (!getAudioState().unlocked && (mode === 'screen' || ticket)) unlockAudio()
    setBusy(true)
    setErr('')
    try {
      if (mode === 'player') await joinPlayer()
      else if (await createRoomAsScreen(aiCount)) location.hash = '#/lobby'
      else setErr('建房失败，请检查连接后重试')
    } finally {
      setBusy(false)
    }
  }

  const close = () => {
    if (busy) return
    setMode(null)
    setErr('')
    if (presetRoomId) location.hash = '#/join'
  }

  return (
    <main className="title-scene">
      <Bar />
      <div className="home-tools"><GameTools /></div>
      <div className="title-menu">
        <TavernLogo />
        <nav ref={nav} aria-label="游戏主菜单">
          {menu.map(([key, icon, label]) => (
            <button key={key} className={`menu-option ${key === 'screen' ? 'primary' : ''}`}
              onClick={() => {
                if (getAudioState().unlocked) sfx.click()
                setMode(key)
              }}>
              <Pixel name={icon} size={26} /><span>{label}</span>
              <Pixel name="star" size={16} />
            </button>
          ))}
        </nav>
      </div>
      {mode === 'rules' && <Rules close={close} />}
      {(mode === 'screen' || mode === 'player') && (
        <Modal title={mode === 'screen' ? '创建房间' : '加入房间'} close={close}>
          <form className="entry-form" onSubmit={e => { e.preventDefault(); void submit() }}>
            {mode === 'screen' ? (
              <>
                <p>这台设备将显示全部身份。请玩家用手机扫码入座。</p>
                <TableMode count={aiCount} onChange={setAiCount} disabled={busy} />
                <button className="btn btn-primary" disabled={busy}>{busy ? '正在建房…' : '生成入座码'}</button>
              </>
            ) : (
              <>
                <label>房间号
                  <input className="input" autoFocus={!presetRoomId} value={roomId} inputMode="numeric"
                    autoComplete="off" placeholder="输入 4 位房间号" disabled={busy || ticketLoading}
                    onChange={e => {
                      setRoomId(e.target.value.replace(/\D/g, '').slice(0, 4))
                      setTicket(null)
                      setErr('')
                    }} />
                </label>
                {ticket && <div className="alias">
                  <span>你的化名<strong>{ticket.nickname}</strong></span>
                  <button type="button" className="btn" onClick={() => void rollTicket(roomId)} disabled={busy || ticketLoading}>换一个</button>
                </div>}
                <button className="btn btn-primary" disabled={busy || ticketLoading}>
                  {ticketLoading ? '抽签中…' : busy ? '正在入座…' : ticket ? '确认入座' : '抽取化名'}
                </button>
              </>
            )}
            {err && <p className="error-text" role="alert">{err}</p>}
          </form>
        </Modal>
      )}
    </main>
  )
}
