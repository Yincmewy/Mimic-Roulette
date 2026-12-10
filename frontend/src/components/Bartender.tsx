import { useGame } from '../store'

const MOOD: Record<string, { face: string; line: string }> = {
  LOBBY: { face: '🥃', line: '欢迎光临，今晚想喝点什么？' },
  ROUND_INTRO: { face: '🍸', line: '新的一轮，酒杯已经摆好。' },
  PLAYER_TURN: { face: '😏', line: '轮到你下注了，可别手抖。' },
  ACTION_RESOLVE: { face: '👀', line: '啧啧，让我看看你喝到了什么。' },
  ACCUSE_FREEZE: { face: '😲', line: '哦？有人要掀桌子了！' },
  GAME_OVER: { face: '🍷', line: '今晚的赢家已经诞生。' },
}

/** 荷官（AI 毒舌酒保）：纯 CSS 呼吸动效 + 表情随状态切换（无素材时用 emoji 兜底） */
export default function Bartender() {
  const state = useGame((s) => s.snapshot?.state)
  const mood = MOOD[state ?? 'LOBBY'] ?? MOOD.LOBBY

  return (
    <div className="flex items-center gap-2.5">
      <div
        className="bartender-breathe text-[52px] leading-none drop-shadow-[0_0_14px_rgba(255,46,99,0.45)]"
        role="img"
        aria-label="荷官"
      >
        {mood.face}
      </div>
      <div className="min-w-0">
        <div className="text-[11px] font-semibold tracking-widest" style={{ color: 'var(--gold)' }}>
          荷官 · 恶魔特饮
        </div>
        <div className="text-[12px] truncate" style={{ color: 'var(--text-dim)' }}>
          {mood.line}
        </div>
      </div>
    </div>
  )
}
