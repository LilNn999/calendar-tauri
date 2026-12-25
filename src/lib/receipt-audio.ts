import type { ReceiptArchiveEffect } from '@/lib/receipts'

let audioCtx: AudioContext | null = null
let lastGrainAt = 0

function getCtx(enabled: boolean): AudioContext | null {
  if (!enabled || typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx) audioCtx = new Ctor()
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

function noiseBuffer(ctx: AudioContext, sec: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * sec))
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
  return buf
}

export const receiptAudio = {
  tick(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const o = c.createOscillator(), g = c.createGain()
    o.type = 'triangle'
    o.frequency.setValueAtTime(760, c.currentTime)
    o.frequency.exponentialRampToValueAtTime(1180, c.currentTime + 0.045)
    g.gain.setValueAtTime(0.08, c.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.055)
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.06)
  },
  clutch(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const o = c.createOscillator(), g = c.createGain()
    o.type = 'triangle'
    o.frequency.setValueAtTime(220, t)
    o.frequency.exponentialRampToValueAtTime(92, t + 0.036)
    g.gain.setValueAtTime(0.08, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04)
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.042)
  },
  stepPulse(enabled: boolean, idx = 0) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const o = c.createOscillator(), og = c.createGain()
    o.type = 'sine'
    const baseHz = 138 + (idx % 3) * 10
    o.frequency.setValueAtTime(baseHz, t)
    o.frequency.exponentialRampToValueAtTime(baseHz * 0.72, t + 0.028)
    og.gain.setValueAtTime(0.022, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.032)
    o.connect(og); og.connect(c.destination); o.start(t); o.stop(t + 0.034)

    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.044)
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(2650, t); f.Q.value = 1.2
    const ng = c.createGain()
    ng.gain.setValueAtTime(0.013, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.042)
    src.connect(f); f.connect(ng); ng.connect(c.destination); src.start(t); src.stop(t + 0.044)
  },
  tearGrain(enabled: boolean, speed = 0.6, progress = 0.5) {
    const c = getCtx(enabled); if (!c) return
    const now = performance.now()
    if (now - lastGrainAt < 26) return
    lastGrainAt = now
    const t = c.currentTime
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.048)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(2200 + progress * 2200 + Math.min(speed, 2) * 550, t)
    f.Q.value = 2.0
    const g = c.createGain()
    const vol = Math.min(0.16, 0.045 + speed * 0.06)
    g.gain.setValueAtTime(0.005, t); g.gain.linearRampToValueAtTime(vol, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.046)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.048)
  },
  tear(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.24)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(5400, t + 0.14)
    f.Q.value = 1.8
    const g = c.createGain()
    g.gain.setValueAtTime(0.01, t); g.gain.linearRampToValueAtTime(0.24, t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.24)
  },
  land(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.06)
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(780, t)
    const g = c.createGain()
    g.gain.setValueAtTime(0.11, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.055)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.06)
  },
  crumpleStage(enabled: boolean, stage: number) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    // 每阶段双层频带：高频脆折 + 中低频揉压摩擦
    const dur = stage === 0 ? 0.13 : stage === 1 ? 0.19 : 0.17
    const src1 = c.createBufferSource(); src1.buffer = noiseBuffer(c, dur)
    const f1 = c.createBiquadFilter(); f1.type = 'bandpass'
    f1.frequency.setValueAtTime(1250 + stage * 480, t)
    f1.frequency.exponentialRampToValueAtTime(2850 + stage * 420, t + dur * 0.7)
    f1.Q.value = 1.9
    const g1 = c.createGain()
    const peak = stage === 2 ? 0.22 : 0.17
    g1.gain.setValueAtTime(0.006, t)
    g1.gain.linearRampToValueAtTime(peak, t + 0.024)
    g1.gain.exponentialRampToValueAtTime(0.001, t + dur)
    src1.connect(f1); f1.connect(g1); g1.connect(c.destination); src1.start(t); src1.stop(t + dur + 0.01)

    const src2 = c.createBufferSource(); src2.buffer = noiseBuffer(c, dur * 0.8)
    const f2 = c.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.setValueAtTime(520 + stage * 110, t)
    const g2 = c.createGain()
    g2.gain.setValueAtTime(0.005, t); g2.gain.linearRampToValueAtTime(0.11, t + 0.02)
    g2.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.8)
    src2.connect(f2); f2.connect(g2); g2.connect(c.destination); src2.start(t); src2.stop(t + dur * 0.82)
  },
  crumpleToss(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    // 纸团抛出轻呼声 + 落篓轻闷响
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.12)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(340, t + 0.11)
    f.Q.value = 1.4
    const g = c.createGain()
    g.gain.setValueAtTime(0.004, t); g.gain.linearRampToValueAtTime(0.085, t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.13)
  },
  crumple(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t0 = c.currentTime
    ;[0, 0.18, 0.42].forEach((offset, idx) => {
      const t = t0 + offset
      const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.16)
      const f = c.createBiquadFilter(); f.type = 'bandpass'
      f.frequency.setValueAtTime(1200 + idx * 420, t); f.Q.value = 2.0
      const g = c.createGain()
      g.gain.setValueAtTime(0.005, t); g.gain.linearRampToValueAtTime(0.18 - idx * 0.015, t + 0.025)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15)
      src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.16)
    })
  },
  foldStep(enabled: boolean, step: number) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    // 折页翻动摩擦 + 压痕轻扫
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.18)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(step === 0 ? 1150 : 1480, t)
    f.frequency.exponentialRampToValueAtTime(step === 0 ? 1850 : 2250, t + 0.16)
    f.Q.value = 1.1
    const g = c.createGain()
    g.gain.setValueAtTime(0.004, t); g.gain.linearRampToValueAtTime(0.11, t + 0.055)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.17)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.18)
  },
  foldDone(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const o = c.createOscillator(), g = c.createGain()
    o.type = 'sine'
    o.frequency.setValueAtTime(740, t)
    o.frequency.exponentialRampToValueAtTime(1040, t + 0.12)
    g.gain.setValueAtTime(0.065, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22)
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.24)
  },
  fold(enabled: boolean) {
    this.foldStep(enabled, 0)
    window.setTimeout(() => this.foldStep(enabled, 1), 360)
    window.setTimeout(() => this.foldDone(enabled), 700)
  },
  stamp(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    // 印章落纸闷击声 + 轻微清脆余音
    const o = c.createOscillator(), g = c.createGain()
    o.type = 'triangle'
    o.frequency.setValueAtTime(195, t); o.frequency.exponentialRampToValueAtTime(62, t + 0.075)
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.085)
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.09)

    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.05)
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(980, t)
    const ng = c.createGain()
    ng.gain.setValueAtTime(0.09, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.048)
    src.connect(f); f.connect(ng); ng.connect(c.destination); src.start(t); src.stop(t + 0.052)
  },
  fade(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const o = c.createOscillator(), g = c.createGain()
    o.type = 'sine'; o.frequency.setValueAtTime(660, t)
    o.frequency.exponentialRampToValueAtTime(990, t + 0.18)
    g.gain.setValueAtTime(0.055, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24)
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.25)
  },
  stackSlideIn(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.2)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(2100, t); f.frequency.exponentialRampToValueAtTime(920, t + 0.19)
    f.Q.value = 1.4
    const g = c.createGain()
    g.gain.setValueAtTime(0.006, t); g.gain.linearRampToValueAtTime(0.14, t + 0.045)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.195)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.21)
  },
  stackCatch(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const o = c.createOscillator(), og = c.createGain()
    o.type = 'triangle'
    o.frequency.setValueAtTime(480, t); o.frequency.exponentialRampToValueAtTime(190, t + 0.065)
    og.gain.setValueAtTime(0.095, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.085)
    o.connect(og); og.connect(c.destination); o.start(t); o.stop(t + 0.09)
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.075)
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(1150, t)
    const ng = c.createGain()
    ng.gain.setValueAtTime(0.09, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.07)
    src.connect(f); f.connect(ng); ng.connect(c.destination); src.start(t); src.stop(t + 0.075)
  },
  stackFlip(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.055)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(2400, t); f.frequency.exponentialRampToValueAtTime(3400, t + 0.05)
    f.Q.value = 1.9
    const g = c.createGain()
    g.gain.setValueAtTime(0.055, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.052)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.056)
  },
  stackPop(enabled: boolean) {
    const c = getCtx(enabled); if (!c) return
    const t = c.currentTime
    const src = c.createBufferSource(); src.buffer = noiseBuffer(c, 0.14)
    const f = c.createBiquadFilter(); f.type = 'bandpass'
    f.frequency.setValueAtTime(1300, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.13)
    f.Q.value = 1.3
    const g = c.createGain()
    g.gain.setValueAtTime(0.005, t); g.gain.linearRampToValueAtTime(0.11, t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.135)
    src.connect(f); f.connect(g); g.connect(c.destination); src.start(t); src.stop(t + 0.145)
  },
  archive(enabled: boolean, effect: ReceiptArchiveEffect) {
    if (effect === 'crumple') this.crumple(enabled)
    else if (effect === 'tear') this.tear(enabled)
    else if (effect === 'fold') this.fold(enabled)
    else this.fade(enabled)
  },
}

/** 半隐式欧拉阻尼弹簧步进器（与原型保持一致，用于 60fps 纸张物理动效） */
export interface SpringVal {
  val: number
  vel: number
}

export function stepSpring(s: SpringVal, target: number, k: number, d: number, dt: number): number {
  const acc = (target - s.val) * k - s.vel * d
  s.vel += acc * dt
  s.val += s.vel * dt
  return s.val
}
