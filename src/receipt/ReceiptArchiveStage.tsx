import { useEffect, useRef, type ReactNode } from 'react'
import { receiptAudio } from '@/lib/receipt-audio'
import type { ReceiptArchiveEffect } from '@/lib/receipts'

interface ReceiptArchiveStageProps {
  effect: ReceiptArchiveEffect | null
  paperBg: string
  paperInk: string
  soundEnabled: boolean
  onComplete?: () => void
  children: ReactNode
}

// 12 顶点多边形：从完整矩形逐帧收拢为带真实棱角的不规则揉皱纸团
const RECT_POLY: [number, number][] = [
  [0, 0], [34, 0], [67, 0], [100, 0],
  [100, 34], [100, 67], [100, 100],
  [67, 100], [34, 100], [0, 100],
  [0, 67], [0, 34],
]
const CRUMPLED_POLY: [number, number][] = [
  [26, 16], [49, 10], [72, 18], [86, 33],
  [82, 54], [88, 72], [70, 86],
  [52, 82], [31, 88], [16, 70],
  [21, 49], [14, 31],
]

// 15 点自然斜向锯齿撕裂路径（左下 -> 右上，模拟手撕热敏纸裂纹）
const TEAR_PTS: [number, number][] = [
  [0, 53], [7, 50.5], [14, 53.5], [22, 49.5], [30, 52],
  [38, 48], [46, 51], [54, 47.5], [62, 50], [70, 46],
  [78, 48.5], [86, 44.5], [93, 47], [100, 43.5],
]

const TEAR_TOP_CLIP = `polygon(0% 0%, 100% 0%, ${[...TEAR_PTS].reverse().map(([x, y]) => `${x}% ${y}%`).join(', ')})`
const TEAR_BOT_CLIP = `polygon(${TEAR_PTS.map(([x, y]) => `${x}% ${y}%`).join(', ')}, 100% 100%, 0% 100%)`
const TEAR_SVG_D = `M ${TEAR_PTS.map(([x, y]) => `${x} ${y}`).join(' L ')}`

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

function interpolatePoly(progress: number, wobble: number): string {
  const pts = RECT_POLY.map(([rx, ry], idx) => {
    const [cx, cy] = CRUMPLED_POLY[idx]
    const phase = idx * 1.37
    const jx = Math.sin(phase + wobble * 5.2) * 3.2 * progress * (1 - progress * 0.45)
    const jy = Math.cos(phase * 1.1 + wobble * 4.7) * 3.2 * progress * (1 - progress * 0.45)
    const x = lerp(rx, cx, progress) + jx
    const y = lerp(ry, cy, progress) + jy
    return `${x.toFixed(1)}% ${y.toFixed(1)}%`
  })
  return `polygon(${pts.join(', ')})`
}

/**
 * 60fps 高拟真物理归档特效舞台：
 * - crumple：抓起初折 -> 二段掌心攥紧微回弹 -> SVG 折痕刻面立体纸团 -> 重力抛物线丢出
 * - tear：斜向不规则纤维撕裂蔓延 -> 纸毛边实时生长 + 错位张力 -> 崩断后双片落叶摆动飘落
 * - fold：下半页真 3D 翻折 180°（90°切素色纸背 + 动态折痕暗影）-> 纵向二次对折压平 -> 收纳滑出
 * - fade：复古圆章弹性盖戳 -> 轻风托起柔焦淡出
 */
export function ReceiptArchiveStage({
  effect,
  paperBg,
  paperInk,
  soundEnabled,
  onComplete,
  children,
}: ReceiptArchiveStageProps) {
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete
  const soundRef = useRef(soundEnabled)
  soundRef.current = soundEnabled

  // crumple refs
  const crumpleWrapRef = useRef<HTMLDivElement>(null)
  const crumplePaperRef = useRef<HTMLDivElement>(null)
  const crumpleCreaseRef = useRef<SVGSVGElement>(null)
  const crumpleBallRef = useRef<HTMLDivElement>(null)

  // tear refs
  const tearTopRef = useRef<HTMLDivElement>(null)
  const tearBotRef = useRef<HTMLDivElement>(null)
  const tearTopPathRef = useRef<SVGPathElement>(null)
  const tearBotPathRef = useRef<SVGPathElement>(null)
  const tearSeamShadowRef = useRef<SVGPathElement>(null)

  // fold refs
  const foldRootRef = useRef<HTMLDivElement>(null)
  const foldPhase1Ref = useRef<HTMLDivElement>(null)
  const foldTopShadeRef = useRef<HTMLDivElement>(null)
  const foldBotFlapRef = useRef<HTMLDivElement>(null)
  const foldBotBackRef = useRef<HTMLDivElement>(null)
  const foldPhase2Ref = useRef<HTMLDivElement>(null)
  const foldLeftShadeRef = useRef<HTMLDivElement>(null)
  const foldRightFlapRef = useRef<HTMLDivElement>(null)
  const foldRightBackRef = useRef<HTMLDivElement>(null)

  // fade refs
  const fadeWrapRef = useRef<HTMLDivElement>(null)
  const fadeStampRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!effect) return
    let rafId = 0
    let done = false
    const t0 = performance.now()
    const fired = new Set<string>()
    const once = (key: string, fn: () => void) => {
      if (!fired.has(key)) {
        fired.add(key)
        fn()
      }
    }

    const finish = () => {
      if (done) return
      done = true
      onCompleteRef.current?.()
    }

    if (effect === 'crumple') {
      const totalMs = 1040
      const step = (now: number) => {
        const ms = now - t0
        const wrap = crumpleWrapRef.current
        const paper = crumplePaperRef.current
        const crease = crumpleCreaseRef.current
        const ball = crumpleBallRef.current
        if (!wrap || !paper || !crease || !ball) return

        once('c0', () => receiptAudio.crumpleStage(soundRef.current, 0))
        if (ms >= 215) once('c1', () => receiptAudio.crumpleStage(soundRef.current, 1))
        if (ms >= 485) once('c2', () => receiptAudio.crumpleStage(soundRef.current, 2))
        if (ms >= 670) once('c3', () => receiptAudio.crumpleToss(soundRef.current))

        let tx = 0
        let ty = 0
        let sx = 1
        let sy = 1
        let rz = 0
        let rx = 0
        let polyP = 0
        let creaseOp = 0
        let ballOp = 0
        let paperOp = 1
        let wrapOp = 1

        if (ms < 220) {
          // 阶段 1：抓起初皱，四角向内塌缩
          const u = easeOutCubic(ms / 220)
          ty = -7 * u
          sx = lerp(1, 0.86, u)
          sy = lerp(1, 0.84, u)
          rz = -4.5 * u
          rx = 8 * u
          polyP = u * 0.36
          creaseOp = u * 0.52
        } else if (ms < 420) {
          // 阶段 2A：第一把用力攥紧
          const u = easeInOutCubic((ms - 220) / 200)
          ty = lerp(-7, -2, u)
          sx = lerp(0.86, 0.53, u)
          sy = lerp(0.84, 0.61, u)
          rz = lerp(-4.5, 11.5, u)
          rx = lerp(8, 16, u)
          polyP = lerp(0.36, 0.78, u)
          creaseOp = lerp(0.52, 0.88, u)
          ballOp = clamp01((u - 0.35) / 0.65) * 0.45
        } else if (ms < 500) {
          // 阶段 2B：换手微回弹（赋予手捏真实感）
          const u = easeOutCubic((ms - 420) / 80)
          ty = lerp(-2, -5, u)
          sx = lerp(0.53, 0.59, u)
          sy = lerp(0.61, 0.56, u)
          rz = lerp(11.5, 6.5, u)
          rx = lerp(16, 12, u)
          polyP = lerp(0.78, 0.72, u)
          creaseOp = 0.85
          ballOp = 0.48
        } else if (ms < 650) {
          // 阶段 2C：第二把捏实为立体纸团
          const u = easeInOutCubic((ms - 500) / 150)
          ty = lerp(-5, 2, u)
          sx = lerp(0.59, 0.34, u)
          sy = lerp(0.56, 0.36, u)
          rz = lerp(6.5, -18, u)
          rx = lerp(12, 22, u)
          polyP = lerp(0.72, 1, u)
          creaseOp = lerp(0.85, 0.96, u)
          ballOp = lerp(0.48, 1, u)
          paperOp = lerp(1, 0.16, u)
        } else {
          // 阶段 3：重力抛物线弹丢（先扬后坠）
          const dt = (ms - 650) / 1000
          const u = clamp01((ms - 650) / (totalMs - 650))
          tx = 76 * dt
          ty = 2 - 165 * dt + 0.5 * 1080 * dt * dt
          const shrink = lerp(1, 0.54, easeInOutCubic(u))
          sx = 0.34 * shrink
          sy = 0.36 * shrink
          rz = -18 + 255 * u
          rx = 22
          polyP = 1
          creaseOp = 0.95
          ballOp = 1
          paperOp = 0.14
          wrapOp = u < 0.62 ? 1 : 1 - (u - 0.62) / 0.38
        }

        paper.style.clipPath = interpolatePoly(polyP, ms / 1000)
        paper.style.opacity = paperOp.toFixed(3)
        crease.style.opacity = creaseOp.toFixed(3)
        ball.style.opacity = ballOp.toFixed(3)
        wrap.style.opacity = clamp01(wrapOp).toFixed(3)
        wrap.style.transform =
          `perspective(860px) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) ` +
          `rotateZ(${rz.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`

        if (ms < totalMs) rafId = requestAnimationFrame(step)
        else finish()
      }
      rafId = requestAnimationFrame(step)
    } else if (effect === 'tear') {
      const ripMs = 430
      const totalMs = 1080
      let lastGrain = -0.1
      const pathLen = tearTopPathRef.current?.getTotalLength() || 130
      const step = (now: number) => {
        const ms = now - t0
        const topEl = tearTopRef.current
        const botEl = tearBotRef.current
        if (!topEl || !botEl) return

        if (ms <= ripMs) {
          // 阶段 1：从左向右沿不规则纤维撕开，实时绘制撕裂毛边 + 张力拉扯
          const raw = ms / ripMs
          const rip = clamp01(raw < 0.25 ? raw * raw * 2.2 : 0.1375 + (raw - 0.25) * 1.15)
          const dashOff = (1 - rip) * pathLen
          for (const path of [tearTopPathRef.current, tearBotPathRef.current, tearSeamShadowRef.current]) {
            if (path) {
              path.style.strokeDasharray = `${pathLen}`
              path.style.strokeDashoffset = `${dashOff.toFixed(2)}`
              path.style.opacity = rip > 0.02 ? '1' : '0'
            }
          }
          if (rip - lastGrain >= 0.095) {
            lastGrain = rip
            receiptAudio.tearGrain(soundRef.current, 0.75 + rip * 0.9, rip)
          }
          const jitter = Math.sin(ms * 0.11) * 0.55 * (1 - rip * 0.3)
          topEl.style.transform =
            `perspective(900px) translate3d(${(-3.2 * rip).toFixed(2)}px, ${(-4.5 * rip).toFixed(2)}px, 0) ` +
            `rotateZ(${(-2.2 * rip + jitter * 0.4).toFixed(2)}deg)`
          botEl.style.transform =
            `perspective(900px) translate3d(${(2.4 * rip).toFixed(2)}px, ${(5.5 * rip).toFixed(2)}px, 0) ` +
            `rotateZ(${(7.2 * rip + jitter).toFixed(2)}deg) rotateX(${(10 * rip).toFixed(2)}deg)`
        } else {
          // 阶段 2：最后一毫米崩断释放，双片轻质热敏纸落叶摆动飘落
          once('tearSnap', () => receiptAudio.tear(soundRef.current))
          for (const path of [tearTopPathRef.current, tearBotPathRef.current]) {
            if (path) {
              path.style.strokeDasharray = `${pathLen}`
              path.style.strokeDashoffset = '0'
              path.style.opacity = '1'
            }
          }
          if (tearSeamShadowRef.current) tearSeamShadowRef.current.style.opacity = '0'

          const u = clamp01((ms - ripMs) / (totalMs - ripMs))
          const flutter1 = Math.sin(u * Math.PI * 2.2) * 5.5
          const flutter2 = Math.sin(u * Math.PI * 2.6 + 0.8) * 6.5
          const fadeOut = u < 0.58 ? 1 : 1 - (u - 0.58) / 0.42

          const topX = -3.2 - 17 * u - flutter1
          const topY = -4.5 - 3 * Math.sin(u * Math.PI) + 28 * u * u
          const topRz = -2.2 - 14 * u + flutter1 * 0.7
          topEl.style.transform =
            `perspective(900px) translate3d(${topX.toFixed(2)}px, ${topY.toFixed(2)}px, 0) ` +
            `rotateZ(${topRz.toFixed(2)}deg) rotateX(${(-16 * u).toFixed(2)}deg) rotateY(${(13 * u).toFixed(2)}deg) scale(${lerp(1, 0.92, u).toFixed(3)})`
          topEl.style.opacity = clamp01(fadeOut).toFixed(3)

          const botX = 2.4 + 19 * u + flutter2
          const botY = 5.5 + 48 * u * u
          const botRz = 7.2 + 20 * u - flutter2 * 0.75
          botEl.style.transform =
            `perspective(900px) translate3d(${botX.toFixed(2)}px, ${botY.toFixed(2)}px, 0) ` +
            `rotateZ(${botRz.toFixed(2)}deg) rotateX(${(10 + 24 * u).toFixed(2)}deg) rotateY(${(-18 * u).toFixed(2)}deg) scale(${lerp(1, 0.9, u).toFixed(3)})`
          botEl.style.opacity = clamp01(fadeOut).toFixed(3)
        }

        if (ms < totalMs) rafId = requestAnimationFrame(step)
        else finish()
      }
      rafId = requestAnimationFrame(step)
    } else if (effect === 'fold') {
      const f1Ms = 430
      const f2Ms = 780
      const totalMs = 1060
      const step = (now: number) => {
        const ms = now - t0
        const root = foldRootRef.current
        const p1 = foldPhase1Ref.current
        const p2 = foldPhase2Ref.current
        if (!root || !p1 || !p2) return

        if (ms < f1Ms) {
          // 第 1 折：下半页绕水平中线真 3D 向上翻折 180° 盖住上半页
          once('f0', () => receiptAudio.foldStep(soundRef.current, 0))
          p1.style.display = 'block'
          p2.style.display = 'none'
          const u = clamp01(ms / f1Ms)
          const eased = u < 0.85 ? easeInOutCubic(u / 0.85) * 1.018 : lerp(1.018, 1, (u - 0.85) / 0.15)
          const deg = Math.min(182, eased * 180)
          if (foldBotFlapRef.current) {
            foldBotFlapRef.current.style.transform = `perspective(920px) rotateX(${deg.toFixed(2)}deg)`
          }
          // 超过 90° 切为素色热敏纸背面，避免镜像反字
          if (foldBotBackRef.current) {
            foldBotBackRef.current.style.opacity = deg >= 90 ? '1' : '0'
          }
          if (foldTopShadeRef.current) {
            const ao = Math.sin(clamp01(deg / 180) * Math.PI) * 0.28 + (deg > 90 ? 0.1 : 0)
            foldTopShadeRef.current.style.opacity = ao.toFixed(3)
          }
        } else if (ms < f2Ms) {
          // 第 2 折：折半后的纸张再由右向左真 3D 纵向对折 180° 并指腹压平
          once('f1', () => receiptAudio.foldStep(soundRef.current, 1))
          p1.style.display = 'none'
          p2.style.display = 'block'
          const u = clamp01((ms - f1Ms) / (f2Ms - f1Ms))
          const foldU = clamp01(u / 0.8)
          const deg = easeInOutCubic(foldU) * 180
          if (foldRightFlapRef.current) {
            foldRightFlapRef.current.style.transform = `perspective(920px) rotateY(${(-deg).toFixed(2)}deg)`
          }
          if (foldRightBackRef.current) {
            foldRightBackRef.current.style.opacity = deg >= 90 ? '1' : '0'
          }
          if (foldLeftShadeRef.current) {
            const ao = Math.sin(clamp01(deg / 180) * Math.PI) * 0.26 + (deg > 90 ? 0.08 : 0)
            foldLeftShadeRef.current.style.opacity = ao.toFixed(3)
          }
          // 最后 20% 轻微压实回弹
          const pressScale = u > 0.8 ? 1 - Math.sin(((u - 0.8) / 0.2) * Math.PI) * 0.035 : 1
          root.style.transform = `scale(${pressScale.toFixed(4)})`
        } else {
          // 第 3 步：整洁小纸块轻盈上提蓄力并滑入归档箱
          once('f2', () => receiptAudio.foldDone(soundRef.current))
          p1.style.display = 'none'
          p2.style.display = 'block'
          if (foldRightFlapRef.current) foldRightFlapRef.current.style.transform = 'perspective(920px) rotateY(-180deg)'
          if (foldRightBackRef.current) foldRightBackRef.current.style.opacity = '1'
          const u = clamp01((ms - f2Ms) / (totalMs - f2Ms))
          const ty = u < 0.22 ? lerp(0, -6, u / 0.22) : lerp(-6, 36, easeInOutCubic((u - 0.22) / 0.78))
          const tx = lerp(0, 14, easeInOutCubic(u))
          const sc = lerp(1, 0.72, easeInOutCubic(u))
          const op = u < 0.35 ? 1 : 1 - (u - 0.35) / 0.65
          root.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotateZ(${(5 * u).toFixed(2)}deg) scale(${sc.toFixed(3)})`
          root.style.opacity = clamp01(op).toFixed(3)
        }

        if (ms < totalMs) rafId = requestAnimationFrame(step)
        else finish()
      }
      rafId = requestAnimationFrame(step)
    } else {
      // fade：复古圆章弹性盖戳 + 轻风托起柔焦淡出
      const totalMs = 740
      const step = (now: number) => {
        const ms = now - t0
        const wrap = fadeWrapRef.current
        const stamp = fadeStampRef.current
        if (!wrap || !stamp) return

        if (ms < 230) {
          const u = clamp01(ms / 230)
          if (u >= 0.45) once('stampHit', () => receiptAudio.stamp(soundRef.current))
          const s = u < 0.55
            ? lerp(1.75, 0.92, easeOutCubic(u / 0.55))
            : lerp(0.92, 1.0, easeOutCubic((u - 0.55) / 0.45))
          stamp.style.opacity = clamp01(u * 2.4).toFixed(3)
          stamp.style.transform = `rotate(-14deg) scale(${s.toFixed(3)})`
          // 盖戳触纸瞬间的 2px 微震
          const jolt = u > 0.45 && u < 0.85 ? Math.sin(((u - 0.45) / 0.4) * Math.PI) * 2.4 : 0
          wrap.style.transform = `translate3d(0, ${jolt.toFixed(2)}px, 0) scale(${(1 - jolt * 0.004).toFixed(4)})`
        } else {
          once('fadeOut', () => receiptAudio.fade(soundRef.current))
          stamp.style.opacity = '1'
          stamp.style.transform = 'rotate(-14deg) scale(1)'
          const u = easeInOutCubic(clamp01((ms - 230) / (totalMs - 230)))
          wrap.style.transform = `perspective(880px) translate3d(0, ${(-18 * u).toFixed(2)}px, 0) rotateX(${(6 * u).toFixed(2)}deg) scale(${lerp(1, 0.94, u).toFixed(3)})`
          wrap.style.filter = `blur(${(u * 2.2).toFixed(2)}px)`
          wrap.style.opacity = clamp01(1 - u).toFixed(3)
        }

        if (ms < totalMs) rafId = requestAnimationFrame(step)
        else finish()
      }
      rafId = requestAnimationFrame(step)
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [effect])

  if (!effect) return <>{children}</>

  if (effect === 'crumple') {
    return (
      <div ref={crumpleWrapRef} className="relative will-change-transform pointer-events-none">
        <div ref={crumplePaperRef} className="relative">
          {children}
          {/* 实时折痕多面体刻面叠加层：高光折脊 + 暗影折谷 */}
          <svg
            ref={crumpleCreaseRef}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none opacity-0"
          >
            <polygon points="0,0 52,18 28,44" fill="rgba(15,23,42,0.16)" />
            <polygon points="52,18 100,0 76,38" fill="rgba(255,255,255,0.42)" />
            <polygon points="28,44 52,18 76,38 56,64" fill="rgba(15,23,42,0.12)" />
            <polygon points="0,0 28,44 12,76 0,100" fill="rgba(255,255,255,0.28)" />
            <polygon points="76,38 100,0 100,66 72,72" fill="rgba(15,23,42,0.22)" />
            <polygon points="28,44 56,64 42,100 12,76" fill="rgba(255,255,255,0.34)" />
            <polygon points="56,64 76,38 100,66 74,100" fill="rgba(15,23,42,0.19)" />
            <polygon points="42,100 56,64 74,100" fill="rgba(255,255,255,0.24)" />
            <path
              d="M 10 14 L 52 18 L 88 26 M 28 44 L 76 38 M 16 74 L 56 64 L 92 68 M 52 18 L 28 44 L 56 64 L 42 96 M 76 38 L 56 64 L 74 96"
              fill="none"
              stroke="rgba(15,23,42,0.34)"
              strokeWidth="0.9"
            />
            <path
              d="M 12 16 L 52 20 L 86 28 M 30 46 L 75 40 M 54 18 L 30 44 L 58 64"
              fill="none"
              stroke="rgba(255,255,255,0.72)"
              strokeWidth="0.7"
            />
          </svg>
        </div>

        {/* 攥实阶段接管的 3D 多面体揉皱纸团核（保留原小票纸色） */}
        <div
          ref={crumpleBallRef}
          className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-0"
        >
          <svg viewBox="0 0 120 120" className="w-[74%] h-[74%] drop-shadow-[0_14px_16px_rgba(15,23,42,0.36)]">
            <polygon points="30,18 62,10 92,24 106,54 96,88 68,106 34,100 16,74 18,40" fill={paperBg} />
            <polygon points="30,18 62,10 56,46 24,48" fill="rgba(255,255,255,0.38)" />
            <polygon points="62,10 92,24 82,58 56,46" fill="rgba(15,23,42,0.14)" />
            <polygon points="92,24 106,54 82,58" fill="rgba(255,255,255,0.22)" />
            <polygon points="56,46 82,58 72,88 44,78" fill="rgba(15,23,42,0.22)" />
            <polygon points="18,40 56,46 44,78 16,74" fill="rgba(15,23,42,0.09)" />
            <polygon points="82,58 106,54 96,88 72,88" fill="rgba(15,23,42,0.3)" />
            <polygon points="44,78 72,88 68,106 34,100" fill="rgba(15,23,42,0.26)" />
            <polygon points="16,74 44,78 34,100" fill="rgba(255,255,255,0.18)" />
            <path
              d="M 30 18 L 56 46 L 92 24 M 18 40 L 56 46 L 82 58 L 96 88 M 56 46 L 44 78 L 68 106 M 44 78 L 72 88 L 82 58"
              fill="none"
              stroke="rgba(15,23,42,0.36)"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path
              d="M 33 21 L 57 44 L 89 26 M 22 42 L 54 48"
              fill="none"
              stroke="rgba(255,255,255,0.72)"
              strokeWidth="1"
            />
            {/* 极淡的皱折残留油墨印迹 */}
            <path
              d="M 42 36 L 68 33 M 36 58 L 62 64 M 50 76 L 76 72"
              fill="none"
              stroke={paperInk}
              strokeOpacity="0.22"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </div>
    )
  }

  if (effect === 'tear') {
    return (
      <div className="relative pointer-events-none">
        {/* 上半片 */}
        <div
          ref={tearTopRef}
          className="relative will-change-transform"
          style={{ clipPath: TEAR_TOP_CLIP, transformOrigin: '92% 44%' }}
        >
          {children}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
            <path
              ref={tearTopPathRef}
              d={TEAR_SVG_D}
              fill="none"
              stroke="rgba(255,255,255,0.92)"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0"
            />
          </svg>
        </div>

        {/* 下半片（严密咬合，随后随撕裂张力沿右角弯折再崩断飘落） */}
        <div
          ref={tearBotRef}
          className="absolute inset-0 will-change-transform"
          style={{ clipPath: TEAR_BOT_CLIP, transformOrigin: '95% 45%' }}
        >
          {children}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
            <path
              ref={tearBotPathRef}
              d={TEAR_SVG_D}
              fill="none"
              stroke="rgba(255,255,255,0.95)"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0"
            />
            <path
              ref={tearSeamShadowRef}
              d={TEAR_SVG_D}
              fill="none"
              stroke="rgba(15,23,42,0.36)"
              strokeWidth="0.7"
              strokeLinecap="round"
              opacity="0"
            />
          </svg>
        </div>
      </div>
    )
  }

  if (effect === 'fold') {
    return (
      <div ref={foldRootRef} className="relative will-change-transform pointer-events-none">
        {/* 第 1 折舞台：固定上半页 + 真 3D 翻折下半页 */}
        <div ref={foldPhase1Ref} className="relative">
          <div className="relative" style={{ clipPath: 'inset(0 0 50% 0)' }}>
            {children}
            <div
              ref={foldTopShadeRef}
              className="absolute left-0 right-0 top-0 h-1/2 pointer-events-none opacity-0"
              style={{ background: 'linear-gradient(180deg, transparent 58%, rgba(15,23,42,0.55) 100%)' }}
            />
          </div>
          <div
            ref={foldBotFlapRef}
            className="absolute inset-0 will-change-transform"
            style={{ clipPath: 'inset(50% 0 0 0)', transformOrigin: '50% 50%' }}
          >
            {children}
            {/* 翻过 90° 后露出的热敏纸素色背面 */}
            <div
              ref={foldBotBackRef}
              className="absolute left-0 right-0 bottom-0 h-1/2 pointer-events-none opacity-0 rn-fold-back"
              style={{ backgroundColor: paperBg }}
            />
          </div>
        </div>

        {/* 第 2 折舞台：已折半纸片继续从右向左真 3D 对折成方正小块 */}
        <div ref={foldPhase2Ref} className="relative hidden">
          <div className="relative" style={{ clipPath: 'inset(0 50% 50% 0)' }}>
            <div className="opacity-0 pointer-events-none">{children}</div>
            <div
              className="absolute left-0 top-0 w-1/2 h-1/2 rn-fold-back rn-fold-packet"
              style={{ backgroundColor: paperBg }}
            />
            <div
              ref={foldLeftShadeRef}
              className="absolute left-0 top-0 w-1/2 h-1/2 pointer-events-none opacity-0"
              style={{ background: 'linear-gradient(90deg, transparent 55%, rgba(15,23,42,0.5) 100%)' }}
            />
          </div>
          <div
            ref={foldRightFlapRef}
            className="absolute inset-0 will-change-transform"
            style={{ clipPath: 'inset(0 0 50% 50%)', transformOrigin: '50% 25%' }}
          >
            <div
              className="absolute right-0 top-0 w-1/2 h-1/2 rn-fold-back"
              style={{ backgroundColor: paperBg }}
            />
            <div
              ref={foldRightBackRef}
              className="absolute right-0 top-0 w-1/2 h-1/2 pointer-events-none opacity-0 rn-fold-back rn-fold-packet"
              style={{ backgroundColor: paperBg }}
            />
          </div>
        </div>
      </div>
    )
  }

  // fade：盖戳 + 柔焦轻浮淡出
  return (
    <div ref={fadeWrapRef} className="relative will-change-transform pointer-events-none">
      {children}
      <div
        ref={fadeStampRef}
        className="rn-archive-stamp opacity-0"
      >
        <span>已归档</span>
        <small>ARCHIVED</small>
      </div>
    </div>
  )
}
