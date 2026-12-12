import { Howl, Howler } from 'howler'
import { A } from './assets'

// ── BGM：素材包《雪国酒馆》循环 ───────────────────────────────────────────
let bgm: HTMLAudioElement | undefined
let voice: HTMLAudioElement | undefined
let state = { unlocked: false, muted: false }
const listeners = new Set<() => void>()

export const getAudioState = () => state

export function subscribeAudio(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function updateState(unlocked: boolean, muted = state.muted) {
  if (unlocked === state.unlocked && muted === state.muted) return
  state = { unlocked, muted }
  listeners.forEach(listener => listener())
}

function musicElement() {
  if (!bgm) {
    bgm = new Audio(A.bgm)
    bgm.loop = true
    bgm.volume = 0.35
    bgm.muted = state.muted
  }
  return bgm
}

function voiceElement() {
  voice ??= new Audio()
  voice.muted = state.muted
  return voice
}

// One silent PCM sample primes the very element used by the preset queue.
const silence = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'

export function unlockAudio() {
  const music = musicElement()
  const speech = voiceElement()
  // Howler initializes the shared SFX context lazily on its first public call.
  Howler.volume()
  const ctx = Howler.ctx
  const resumed = ctx && ctx.state !== 'running' ? ctx.resume() : Promise.resolve()
  if (!speech.src) speech.src = silence
  // Issue both play calls during the click, before awaiting network/buffer readiness.
  void Promise.all([resumed, music.play(), speech.play()]).then(() => {
    if (bgm === music) updateState(true)
  }).catch(() => { /* A blocked autoplay attempt can be retried on the next gesture. */ })
}

export function toggleMute() {
  const muted = !state.muted
  Howler.mute(muted)
  if (bgm) bgm.muted = muted
  if (voice) voice.muted = muted
  updateState(state.unlocked, muted)
}

export function playBgm(kind?: 'lobby' | 'game') {
  if (kind === 'game' && !state.unlocked) unlockAudio()
  else void musicElement().play().catch(() => { /* Browser requires a gesture. */ })
}

export function stopBgm() {
  voiceSession++
  finishVoice?.()
  bgm?.pause()
  bgm = undefined
  updateState(false)
}

type PresetCategory = 'round_started' | 'item_double' | 'poison_hit' | 'accuse_started'
  | 'accuse_success' | 'accuse_fail' | 'ai_meltdown'
type Presets = Partial<Record<PresetCategory, { url: string }[]>>

const aiBase = import.meta.env.DEV ? '' : (import.meta.env.VITE_AI_BRAIN_URL ?? '').replace(/\/+$/, '')
let presets: Promise<Presets> | undefined
let voiceQueue = Promise.resolve()
let voiceSession = 0
let finishVoice: (() => void) | undefined

async function loadPresets(): Promise<Presets> {
  const response = await fetch(`${aiBase}/tts/presets`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error('Preset manifest unavailable')
  const manifest = await response.json()
  if (!manifest?.presets) throw new Error('Invalid preset manifest')
  return manifest.presets
}

async function playVoice(url: string) {
  const speech = voiceElement()
  speech.src = aiBase + url
  try {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 12000)
      const finish = () => {
        window.clearTimeout(timer)
        resolve()
      }
      finishVoice = finish
      speech.onplaying = () => { if (bgm) bgm.volume = 0.15 }
      speech.onended = speech.onerror = finish
      void speech.play().catch((error: DOMException) => {
        if (error.name === 'NotAllowedError') updateState(false)
        finish()
      })
    })
  } finally {
    finishVoice = undefined
    speech.onplaying = speech.onended = speech.onerror = null
    speech.pause()
    speech.removeAttribute('src')
    speech.load()
    if (bgm) bgm.volume = 0.35
  }
}

export function playPresetCategory(category: PresetCategory) {
  const session = voiceSession
  voiceQueue = voiceQueue.then(async () => {
    if (session !== voiceSession) return
    presets ??= loadPresets().catch(error => {
      presets = undefined // 服务恢复后，下一次播报重新取清单
      throw error
    })
    const clips = (await presets)[category]
    if (session === voiceSession && clips?.length) await playVoice(clips[Math.floor(Math.random() * clips.length)].url)
  }).catch(() => { /* Optional voice channel may be offline. */ })
  return voiceQueue
}

export function playAccuseSuccessCombo() {
  playPresetCategory('ai_meltdown')
  return playPresetCategory('accuse_success')
}

// ── SFX：优先播放素材包 wav，加载失败自动回退 WebAudio 合成 ─────────────────
type SfxName = keyof typeof A.sfx

const fileCache: Partial<Record<SfxName, Howl>> = {}
const fileOk: Partial<Record<SfxName, boolean>> = {}

function file(name: SfxName): Howl | null {
  if (fileOk[name] === false) return null
  let h = fileCache[name]
  if (!h) {
    h = new Howl({
      src: [A.sfx[name]],
      volume: 0.7,
      onloaderror: () => {
        fileOk[name] = false
      },
    })
    fileCache[name] = h
  }
  return h
}

// ── WebAudio 合成兜底 ──────────────────────────────────────────────────────
function ensureCtx() {
  const ctx = Howler.ctx
  if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {})
  return ctx
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.2, when = 0, slideTo?: number) {
  const a = ensureCtx()
  if (!a) return
  const t = a.currentTime + when
  const o = a.createOscillator()
  const g = a.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(slideTo, 1), t + dur)
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.001, t + dur)
  o.connect(g)
  g.connect(Howler.masterGain)
  o.start(t)
  o.stop(t + dur + 0.02)
}

function noise(dur: number, vol = 0.25, lowpass = 12000, when = 0) {
  const a = ensureCtx()
  if (!a) return
  const n = Math.floor(a.sampleRate * dur)
  const buf = a.createBuffer(1, n, a.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
  const src = a.createBufferSource()
  src.buffer = buf
  const f = a.createBiquadFilter()
  f.type = 'lowpass'
  f.frequency.value = lowpass
  const g = a.createGain()
  const t = a.currentTime + when
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.001, t + dur)
  src.connect(f)
  f.connect(g)
  g.connect(Howler.masterGain)
  src.start(t)
}

function play(name: SfxName, synth: () => void) {
  const h = file(name)
  if (h) h.play()
  else synth()
}

export const sfx = {
  /** 倒酒 */
  pour() {
    play('pour', () => {
      noise(0.7, 0.12, 900)
      tone(300, 0.4, 'sine', 0.05, 0.05, 140)
    })
  },
  /** 冰块撞击 */
  ice() {
    play('ice', () => {
      tone(2400, 0.06, 'triangle', 0.15, 0)
      tone(3200, 0.05, 'triangle', 0.12, 0.09)
    })
  },
  /** 酒杯滑动 */
  glass() {
    play('glass', () => tone(1800, 0.25, 'sine', 0.06, 0, 2400))
  },
  /** 心跳（毒酒） */
  heartbeat() {
    play('heartbeat', () => {
      tone(62, 0.16, 'sine', 0.5, 0, 40)
      tone(56, 0.2, 'sine', 0.42, 0.24, 36)
    })
  },
  /** 拍桌 */
  slam() {
    play('slam', () => {
      noise(0.12, 0.5, 2000)
      tone(90, 0.25, 'sine', 0.5, 0, 38)
    })
  },
  /** 揭穿 AI 故障警报 */
  alarm() {
    play('alarm', () => {
      tone(880, 0.12, 'square', 0.12, 0)
      tone(660, 0.12, 'square', 0.12, 0.14)
      noise(0.5, 0.15, 6000, 0.4)
    })
  },
  /** 安全酒 */
  safe() {
    play('safe', () => {
      tone(1320, 0.18, 'sine', 0.12, 0, 1760)
      tone(1980, 0.22, 'sine', 0.08, 0.1)
    })
  },
  /** 毒酒 */
  poison() {
    play('poison', () => {
      tone(110, 0.5, 'sawtooth', 0.2, 0, 40)
      noise(0.4, 0.2, 800)
    })
  },
  /** 新一轮 */
  roundStart() {
    play('roundStart', () => tone(520, 0.4, 'triangle', 0.15, 0, 780))
  },
  /** 倒计时滴答（≤5s） */
  tick() {
    play('tick', () => tone(1200, 0.05, 'square', 0.06))
  },
  /** 胜利 / 失败 */
  victory() {
    play('victory', () => {
      tone(660, 0.3, 'triangle', 0.18, 0)
      tone(880, 0.5, 'triangle', 0.18, 0.25)
    })
  },
  defeat() {
    play('defeat', () => {
      tone(220, 0.5, 'sawtooth', 0.15, 0, 110)
      tone(165, 0.6, 'sawtooth', 0.15, 0.3, 82)
    })
  },
  /** 拍桌冻结（4s 长音效，accuse_started 时用） */
  freeze() {
    play('freeze', () => {
      tone(440, 1.2, 'sine', 0.12, 0, 220)
      noise(0.3, 0.2, 3000)
    })
  },
  /** 消息提示 */
  pop() {
    play('click', () => tone(660, 0.08, 'triangle', 0.08, 0, 880))
  },
  /** UI 点击 */
  click() {
    play('click', () => tone(880, 0.06, 'triangle', 0.08))
  },
}
