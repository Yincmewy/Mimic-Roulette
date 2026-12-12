import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { getAudioState, subscribeAudio, toggleMute, unlockAudio } from '../audio'
import { A } from '../assets'
import { ITEM_META, ITEM_ORDER } from '../items'
import { Pixel } from './PixelArt'

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog className="popup panel" ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close() }}
      onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className="popup-body">
        <header><h2>{title}</h2>
          <button className="icon-btn" aria-label="关闭" onClick={close}><Pixel name="close" /></button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function GameTools({ rules = false }: { rules?: boolean }) {
  const { unlocked, muted } = useSyncExternalStore(subscribeAudio, getAudioState)
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement)
  const [showRules, setShowRules] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  const sound = unlocked && !muted
  const soundLabel = sound ? '静音' : '开启声音'
  const screenLabel = fullscreen ? '退出全屏' : '全屏'
  return (
    <div className="game-tools">
      {rules && <button title="玩法说明" aria-label="玩法说明" className="icon-btn" onClick={() => setShowRules(true)}><Pixel name="book" /></button>}
      <button title={soundLabel} aria-label={soundLabel} className="icon-btn" onClick={() => {
        if (muted || unlocked) toggleMute()
        if (!unlocked) unlockAudio()
      }}><Pixel name={sound ? 'sound' : 'mute'} /></button>
      {document.fullscreenEnabled && !failed && <button title={screenLabel} aria-label={screenLabel} className="icon-btn expand-btn"
        onClick={() => void (fullscreen ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => setFailed(true))}>
        <Pixel name={fullscreen ? 'shrink' : 'expand'} />
      </button>}
      {showRules && <Rules close={() => setShowRules(false)} />}
    </div>
  )
}

export function Rules({ close }: { close: () => void }) {
  return <Modal title="玩法说明" close={close}>
    <div className="rules">
      <h3>四位酒客，谁在伪装？</h3>
      <p>用大屏建房，真人各用一部手机扫码。大屏能看到所有身份和杯底，玩家别偷看。</p>
      <p>每人 3 点生命。让所有 AI 出局，真人就赢了。真人全部出局，AI 获胜。</p>
      <h3>六杯里有两杯毒酒</h3>
      <p>轮到你时，先用道具，再决定自己喝或敬给别人。毒酒扣 1 点生命。自饮安全酒可再行动一次，背包没满还能摸一件道具。25 秒没选就算自饮。</p>
      <h3>酒保对账</h3>
      <p>双 AI 局每喝两杯，大家用 10 秒投票，表明是否相信上一位行动者。酒保从票多的一边抽一人，再配一名对手。点到的两人中恰有一位 AI。整局最多查两次。</p>
      <h3>拍桌指认</h3>
      <p>任何人的行动回合都可以指认，一局只有一次。猜中让 AI 出局，自己回 1 点生命。猜错扣 2 点生命。</p>
      {ITEM_ORDER.map(item => <div className="rule-item" key={item}><img src={A.item(item)} alt="" /><div><b>{ITEM_META[item].name}</b><p>{ITEM_META[item].desc}</p></div></div>)}
    </div>
  </Modal>
}

export function TableMode({ count, onChange, joined = 0, disabled }: {
  count: number; onChange: (n: number) => void; joined?: number; disabled?: boolean
}) {
  return <div className="mode-picker" role="group" aria-label="选择人数">
    {[2, 1].map(n => (
      <button key={n} className="btn" type="button" aria-pressed={count === n}
        disabled={disabled || joined > 4 - n} onClick={() => onChange(n)}>
        <b>{4 - n} 真人 + {n} AI</b>
        <span>{n === 2 ? '酒保对账' : '经典模式'}</span>
      </button>
    ))}
  </div>
}

export function useReducedMotion() {
  const [reduce, setReduce] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduce(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduce
}
