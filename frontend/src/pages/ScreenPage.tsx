import { useGame } from '../store'
import Bartender from '../components/Bartender'
import ChatPanel from '../components/ChatPanel'
import { AuditHistoryPanel } from '../components/AuditPanel'
import GameTable from '../components/GameTable'
import { Pixel } from '../components/PixelArt'
import { A, charOfSeat } from '../assets'

export default function ScreenPage() {
  const snapshot = useGame(s => s.snapshot)
  const role = useGame(s => s.role)

  if (role !== 'screen' || !snapshot || snapshot.state === 'LOBBY') {
    return <div className="center-message">
      <Pixel name="eye" size={48} />
      <h2>{role === 'screen' ? '等待开桌' : '仅房主可以查看全桌身份'}</h2>
      <button className="btn" onClick={() => (location.hash = role ? '#/lobby' : '#/join')}>
        {role ? '回到房间' : '返回主菜单'}
      </button>
    </div>
  }

  const thoughts = snapshot.godView?.aiThoughts ?? []
  return (
    <main className="spectator">
      <Bartender />
      <div className="broadcast">
        <GameTable screen />
        <aside className="feed panel">
          <h2><Pixel name="eye" />拟态客心声</h2>
          <div className="thought-list">
            {thoughts.slice(-5).reverse().map((t, i) => (
              <div className="thought" key={t.ts + '-' + i}>
                <img src={A.char(charOfSeat(t.seatId), 'smug')} alt="" />
                <div>
                  <b>{t.seatId + 1} 号　{snapshot.seats.find(s => s.seatId === t.seatId)?.nickname}</b>
                  <p>{t.text}</p>
                </div>
              </div>
            ))}
            {!thoughts.length && <p className="muted">拟态客还没行动</p>}
          </div>
          <h2><Pixel name="chat" />酒桌谈话</h2>
          <ChatPanel />
          <AuditHistoryPanel />
        </aside>
      </div>
    </main>
  )
}
