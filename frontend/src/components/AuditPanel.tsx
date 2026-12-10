import { useState } from 'react'
import { useGame } from '../store'
import type { AuditResultPayload } from '../types'

const VOTE_LABEL: Record<string, string> = {
  TRUST: '🙂 信',
  DOUBT: '😒 疑',
  ABSTAIN: '弃权',
  OUT: '出局',
}

/** 酒保对账投票面板（AUDIT_VOTE 10 秒） */
export function AuditVotePanel() {
  const snapshot = useGame((s) => s.snapshot)
  const mySeatId = useGame((s) => s.mySeatId)
  const vote = useGame((s) => s.vote)
  const audit = snapshot?.audit
  if (!audit || snapshot?.state !== 'AUDIT_VOTE') return null
  const t = audit.topic
  const myChoice = snapshot?.you?.auditChoice
  const actor = snapshot?.seats.find((s) => s.seatId === t.actorSeat)?.nickname ?? `${t.actorSeat + 1}号`
  const drinker = snapshot?.seats.find((s) => s.seatId === t.drinkerSeat)?.nickname ?? `${t.drinkerSeat + 1}号`

  return (
    <div className="panel px-3 py-2.5" style={{ borderColor: 'var(--violet)' }}>
      <div className="text-[11px] font-semibold tracking-wider mb-1" style={{ color: 'var(--violet)' }}>
        🍸 酒保对账 · 第 {audit.auditId} 次
      </div>
      {snapshot?.auditCaption && (
        <div className="text-[12px] mb-1.5" style={{ color: 'var(--gold)' }}>
          「{snapshot.auditCaption}」
        </div>
      )}
      <div className="text-[12px] mb-1.5" style={{ color: 'var(--text-dim)' }}>
        上一杯：{actor}{t.action === 'TOAST_OTHER' ? ' 敬给 ' : ' 自己喝下 '}
        {t.action === 'TOAST_OTHER' ? drinker : ''} →
        <span style={{ color: t.drinkResult === 'poison' ? 'var(--accent)' : 'var(--green)' }}>
          {t.drinkResult === 'poison' ? ' ☠️ 毒酒' : ' 🍹 安全酒'}
        </span>
      </div>
      <div className="text-[13px] font-bold mb-1.5">你信这位行动者吗？</div>
      {mySeatId == null ? (
        <div className="text-[12px]" style={{ color: 'var(--text-dim)' }}>
          👁️ 大屏观察中 · 票数保密，等全桌亮票…
        </div>
      ) : myChoice ? (
        <div className="text-[13px]" style={{ color: 'var(--violet)' }}>
          已投：{myChoice === 'TRUST' ? '🙂 我信 TA' : '😒 我怀疑 TA'}（等全桌亮票…）
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-primary py-2 text-[13px]" onClick={() => vote('TRUST')}>
            🙂 我信 TA
          </button>
          <button className="btn btn-violet py-2 text-[13px]" onClick={() => vote('DOUBT')}>
            😒 我怀疑 TA
          </button>
        </div>
      )}
    </div>
  )
}

/** 常驻对账记录面板（auditHistory） */
export function AuditHistoryPanel() {
  const [open, setOpen] = useState(false)
  const history = useGame((s) => s.snapshot?.auditHistory ?? [])
  const seats = useGame((s) => s.snapshot?.seats ?? [])

  if (history.length === 0 && !open) return null

  return (
    <div className="space-y-1.5">
      <button className="btn btn-ghost w-full py-1.5 text-[11px]" onClick={() => setOpen(!open)}>
        🧾 对账记录（{history.length} 次）{open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="panel px-3 py-2 space-y-2">
          {history.map((r: AuditResultPayload) => (
            <AuditRecord key={r.auditId} r={r} seatName={(id) => seats.find((s) => s.seatId === id)?.nickname ?? `${id + 1}号`} />
          ))}
          {history.length === 0 && (
            <div className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
              还没对过账
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function AuditRecord({ r, seatName }: { r: AuditResultPayload; seatName: (id: number) => string }) {
  const t = r.topic
  return (
    <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-dim)' }}>
      <div>
        <span style={{ color: 'var(--gold)' }}>第 {r.auditId} 次（第 {r.round} 轮）</span>：
        {seatName(t.actorSeat)}{t.action === 'TOAST_OTHER' ? ` 敬 ${seatName(t.drinkerSeat)}` : ' 自饮'}，
        {t.drinkResult === 'poison' ? '☠️ 毒酒' : '🍹 安全酒'}
      </div>
      <div>
        亮票：[{r.votes.map((v, i) => `${i + 1}号${VOTE_LABEL[v] ?? v}`).join(' · ')}]
      </div>
      <div style={{ color: 'var(--violet)' }}>
        酒保查验 {r.checkedSeats.map((id) => `${id + 1}号`).join('、')}：其中{' '}
        <span style={{ color: 'var(--accent)' }}>{r.aiCount}</span> 个 AI
      </div>
    </div>
  )
}
