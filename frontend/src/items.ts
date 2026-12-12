import type { ItemType } from './types'

export const ITEM_META: Record<ItemType, { name: string; short: string; desc: string }> = {
  peek: { name: '窥视镜', short: '窥视', desc: '偷看当前这杯，只有你知道结果。' },
  swap: { name: '暗手调包', short: '调包', desc: '把当前杯和后面指定的一杯交换。' },
  double: { name: '烈酒加倍', short: '加倍', desc: '当前杯如果是毒酒，喝的人扣 2 点生命。' },
  handcuff: { name: '禁酒手铐', short: '手铐', desc: '让一位对手跳过下次行动。对方仍可以拍桌。' },
}

export const ITEM_ORDER: ItemType[] = ['peek', 'swap', 'double', 'handcuff']
