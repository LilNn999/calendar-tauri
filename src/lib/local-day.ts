import { addDays, startOfDay } from 'date-fns'
import { toDateString } from './utils.ts'

const DAY_CHECK_INTERVAL_MS = 30_000

export function millisecondsUntilLocalMidnight(now: Date): number {
  return startOfDay(addDays(now, 1)).getTime() - now.getTime()
}

// 表单关闭或仍在使用旧的默认日期时，跟随当天日期。
export function resolveDraftDate(draftDate: string | undefined, previousDay: string, today: string): string {
  return draftDate && draftDate !== previousDay ? draftDate : today
}

interface LocalDayWatcherOptions {
  getObservedDay: () => string
  onDayChange: (day: string) => void
  onSameDayVisible?: () => void
  getNow?: () => Date
  focusTarget?: EventTarget
  visibilityTarget?: EventTarget & { readonly visibilityState: DocumentVisibilityState }
}

export function watchLocalDay({
  getObservedDay,
  onDayChange,
  onSameDayVisible,
  getNow = () => new Date(),
  focusTarget = window,
  visibilityTarget = document,
}: LocalDayWatcherOptions): () => void {
  let midnightTimer: ReturnType<typeof setTimeout> | undefined

  const check = () => {
    const now = getNow()
    const day = toDateString(now)
    // 每次以当前本地时间重设午夜定时，校正休眠或调时造成的偏移。
    clearTimeout(midnightTimer)
    midnightTimer = setTimeout(check, millisecondsUntilLocalMidnight(now))
    if (day === getObservedDay()) return false
    onDayChange(day)
    return true
  }

  const onVisible = () => {
    if (visibilityTarget.visibilityState === 'visible' && !check()) onSameDayVisible?.()
  }

  check()
  const fallbackTimer = setInterval(check, DAY_CHECK_INTERVAL_MS)
  focusTarget.addEventListener('focus', check)
  visibilityTarget.addEventListener('visibilitychange', onVisible)
  return () => {
    clearTimeout(midnightTimer)
    clearInterval(fallbackTimer)
    focusTarget.removeEventListener('focus', check)
    visibilityTarget.removeEventListener('visibilitychange', onVisible)
  }
}
