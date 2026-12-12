import { useGame } from '../store'
import { A, charOfSeat } from '../assets'
import { GameTools } from '../components/GameUI'

const reasons = {
  all_ai_eliminated: '所有拟态客都已出局',
  last_human_standing: '最后一位酒客是真人',
  all_human_eliminated: '所有真人都已出局',
}

export default function ResultPage() {
  const game = useGame(s => s.gameOver)
  const leaveRoom = useGame(s => s.leaveRoom)
  if (!game) return (
    <div className="center-message">
      <button className="btn" onClick={() => (location.hash = '#/lobby')}>回到房间</button>
    </div>
  )

  return (
    <main className="results">
      <GameTools />
      <div className="recap">
        <header>
          <h1>{game.winner === 'human' ? '真人阵营获胜' : '拟态客获胜'}</h1>
          <p>{reasons[game.reason]}</p>
        </header>
        <div className="reveal">
          {game.seats.map(s => (
            <div key={s.seatId}>
              <img src={A.char(charOfSeat(s.seatId), s.camp === 'ai' ? 'smug' : 'normal')} alt="" />
              <b>{s.seatId + 1} 号　{s.nickname}</b>
              <span className={s.camp}>{s.camp === 'ai' ? 'AI 拟态客' : '真人'}　{s.alive ? `生命 ${s.hp}` : '已出局'}</span>
            </div>
          ))}
        </div>
        {!!game.highlights.length && (
          <section className="highlights">
            <h2>拟态客的两副面孔</h2>
            {game.highlights.map((h, i) => (
              <div key={i} className="panel">
                <b>第 {h.round} 轮　{h.seatId + 1} 号　{h.truth === 'poison' ? '毒酒' : '安全酒'}</b>
                <p><span>桌上说</span>{h.publicChat}</p>
                <p><span>心里想</span>{h.innerThought}</p>
              </div>
            ))}
          </section>
        )}
        <button className="btn btn-primary start" onClick={leaveRoom}>返回主菜单</button>
      </div>
    </main>
  )
}
