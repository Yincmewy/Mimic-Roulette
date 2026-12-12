import { useState } from 'react'
import { useGame } from '../store'
import type { AuditResultPayload } from '../types'
import { Modal } from './GameUI'

const labels: Record<string, string> = { TRUST: '信', DOUBT: '疑', ABSTAIN: '弃权', OUT: '出局' }

export function AuditClue({ result }: { result: AuditResultPayload }) {
  const seats = result.checkedSeats.map(id => `${id + 1} 号`).join('和')
  if (result.aiCount !== 1) return <>{seats}中有 {result.aiCount} 个 AI</>
  return <>{seats}中，恰有一人是 AI</>
}

export function AuditVotePanel() {
  const snapshot = useGame(s => s.snapshot)
  const vote = useGame(s => s.vote)
  const [pending, setPending] = useState<typeof snapshot>(null)
  const audit = snapshot?.audit
  if (!audit || snapshot.state !== 'AUDIT_VOTE') return null
  const t = audit.topic
  const choice = snapshot.you?.auditChoice
  const alive = snapshot.seats.find(s => s.seatId === snapshot.you?.seatId)?.alive

  return (
    <div className="audit-vote panel">
      <h2>你信 {t.actorSeat + 1} 号吗？</h2>
      {snapshot.auditCaption && <p>{snapshot.auditCaption}</p>}
      <p>{t.actorSeat + 1} 号{t.action === 'TOAST_OTHER' ? `敬给 ${t.drinkerSeat + 1} 号` : '自饮'}的是{t.drinkResult === 'poison' ? '毒酒' : '安全酒'}</p>
      {!alive ? <b>等待全桌亮票</b> : choice ? <b role="status">已投「{labels[choice]}」，等待亮票</b> : pending === snapshot ? <b>正在投票…</b> : (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-primary" onClick={() => { setPending(snapshot); vote('TRUST') }}>我信</button>
          <button className="btn" onClick={() => { setPending(snapshot); vote('DOUBT') }}>我怀疑</button>
        </div>
      )}
    </div>
  )
}

export function AuditHistoryPanel() {
  const [open, setOpen] = useState(false)
  const history = useGame(s => s.snapshot?.auditHistory)
  if (!history?.length) return null

  return (
    <>
      <button className="btn history" onClick={() => setOpen(true)}>对账 {history.length}</button>
      {open && <Modal title="酒保对账" close={() => setOpen(false)}>
        {history.map(r => (
          <div key={r.auditId} className="record">
            <h3>第 {r.round} 轮　对账 {r.auditId}</h3>
            <p>{r.topic.actorSeat + 1} 号{r.topic.action === 'TOAST_OTHER' ? `敬给 ${r.topic.drinkerSeat + 1} 号` : '自饮'}，{r.topic.drinkResult === 'poison' ? '毒酒' : '安全酒'}</p>
            <p>{r.votes.map((v, i) => `${i + 1} 号${labels[v] ?? v}`).join('　')}</p>
            <b><AuditClue result={r} /></b>
          </div>
        ))}
      </Modal>}
    </>
  )
}
