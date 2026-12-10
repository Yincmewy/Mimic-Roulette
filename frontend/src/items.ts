import type { ItemType } from './types'

/** 道具 → 中文名 / 图标 / 描述。协议枚举（peek|swap|double|handcuff）的唯一映射点 */
export const ITEM_META: Record<ItemType, { name: string; icon: string; desc: string }> = {
  peek: { name: '窥视镜', icon: '👁️', desc: '偷看即将被喝的这一杯：安全还是毒酒' },
  swap: { name: '暗手调包', icon: '🂠', desc: '把当前杯与转盘任意位置互换（只公开"调包了"）' },
  double: { name: '烈酒加倍', icon: '🔥', desc: '若下一杯是毒酒，伤害翻倍（扣 2 血）' },
  handcuff: { name: '禁酒手铐', icon: '🔗', desc: '跳过指定一名玩家的下一次行动回合' },
}

export const ITEM_ORDER: ItemType[] = ['peek', 'swap', 'double', 'handcuff']

export const DRINK_META = {
  safe: { label: '安全果酒', icon: '🍹' },
  poison: { label: '恶魔毒酒', icon: '☠️' },
} as const
