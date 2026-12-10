// ── 像素素材清单（与 asset_pack manifest.json v1.5.1 对应）──────────────────
// 设计约定：对局中全员使用统一匿名头像（隐藏身份）；角色立绘只在
// 大厅与结算复盘（revealed / GAME_OVER）出现。

export const CHARACTERS = ['rose', 'mint', 'honey', 'lilac'] as const
export type CharacterName = (typeof CHARACTERS)[number]

export const CHARACTER_THEME: Record<CharacterName, string> = {
  rose: '蔷薇马丁尼',
  mint: '薄荷莫斯科骡子',
  honey: '落日螺丝起子',
  lilac: '紫罗兰菲士',
}

/** 座位 → 角色（后端随机重排座位后应下发该映射；Mock 暂用固定映射） */
export function charOfSeat(seatId: number): CharacterName {
  return CHARACTERS[((seatId % 4) + 4) % 4]
}

export const A = {
  // 背景与特效
  bg: '/assets/bg/tavern.png',
  vignette: '/assets/bg/vignette.png',
  scanlines: '/assets/bg/scanlines.png',
  glitch: '/assets/bg/glitch.png',
  poisonFlash: '/assets/bg/poison_flash.png',
  // 角色
  anonymous: '/assets/chars/anonymous.png',
  char: (c: CharacterName, expr: 'normal' | 'smug' | 'shock' = 'normal') =>
    `/assets/chars/${c}_${expr}.png`,
  animChar: (c: CharacterName, state: 'idle' | 'action' | 'shock') =>
    `/assets/anim/chars/${c}_${state}.webp`,
  // 酒杯
  drink: (kind: 'safe' | 'poison' | 'unknown') => `/assets/drinks/${kind}.png`,
  animDrink: (kind: 'safe' | 'poison' | 'unknown') => `/assets/anim/drinks/${kind}.webp`,
  // 道具
  item: (i: 'peek' | 'swap' | 'double' | 'handcuff') => `/assets/items/${i}.png`,
  animItem: (i: 'peek' | 'swap' | 'double' | 'handcuff') => `/assets/anim/items/${i}.webp`,
  // 特效动画（非循环 webp）
  fxPoison: '/assets/anim/fx/poison_flash.webp',
  fxReveal: '/assets/anim/fx/ai_reveal.webp',
  fxFreeze: '/assets/anim/fx/accuse_freeze.webp',
  // UI 9-slice
  uiPanel: '/assets/ui/panel.png',
  uiBtnNormal: '/assets/ui/btn_normal.png',
  uiBtnHover: '/assets/ui/btn_hover.png',
  uiBtnDanger: '/assets/ui/btn_danger.png',
  sanityFull: '/assets/ui/sanity_full.png',
  sanityEmpty: '/assets/ui/sanity_empty.png',
  // 音频
  bgm: '/assets/audio/bgm.mp3',
  sfx: {
    pour: '/assets/audio/sfx/pour.wav',
    ice: '/assets/audio/sfx/ice_clink.wav',
    glass: '/assets/audio/sfx/glass_slide.wav',
    heartbeat: '/assets/audio/sfx/heartbeat_loop.wav',
    slam: '/assets/audio/sfx/table_slam.wav',
    alarm: '/assets/audio/sfx/ai_reveal_glitch.wav',
    safe: '/assets/audio/sfx/drink_safe.wav',
    poison: '/assets/audio/sfx/drink_poison.wav',
    roundStart: '/assets/audio/sfx/round_start.wav',
    tick: '/assets/audio/sfx/countdown_tick.wav',
    victory: '/assets/audio/sfx/victory_sting.wav',
    defeat: '/assets/audio/sfx/defeat_sting.wav',
    click: '/assets/audio/sfx/ui_click.wav',
    hover: '/assets/audio/sfx/ui_hover.wav',
    freeze: '/assets/audio/sfx/accuse_freeze_4s.wav',
  } as const,
} as const
