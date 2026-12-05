import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { millisecondsUntilLocalMidnight, resolveDraftDate, watchLocalDay } from './local-day.ts'
import { toDateString } from './utils.ts'

function startWatcher(t: TestContext, start: Date) {
  // 分开控制系统时间和计时器，模拟休眠期间计时器暂停。
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let now = start
  let observedDay = toDateString(now)
  const changes: string[] = []
  const focusTarget = new EventTarget()
  const visibilityTarget = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
  })
  const onSameDayVisible = t.mock.fn()
  const stop = watchLocalDay({
    getObservedDay: () => observedDay,
    onDayChange: (day) => {
      observedDay = day
      changes.push(day)
    },
    onSameDayVisible,
    getNow: () => now,
    focusTarget,
    visibilityTarget,
  })
  t.after(stop)
  return {
    changes,
    focusTarget,
    visibilityTarget,
    onSameDayVisible,
    stop,
    setTime: (date: Date) => { now = date },
    setObservedDay: (day: string) => { observedDay = day },
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms)
      t.mock.timers.tick(ms)
    },
  }
}

test('倒计时以本地午夜为边界，覆盖跨年和午夜整点', () => {
  assert.equal(millisecondsUntilLocalMidnight(new Date(2026, 11, 31, 23, 59, 59, 999)), 1)
  assert.equal(millisecondsUntilLocalMidnight(new Date(2027, 0, 1)), 24 * 60 * 60 * 1000)
})

test('夏令时切换日按实际一天的长度计算下次午夜', () => {
  const previousTz = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    assert.equal(millisecondsUntilLocalMidnight(new Date(2026, 2, 8)), 23 * 60 * 60 * 1000)
    assert.equal(millisecondsUntilLocalMidnight(new Date(2026, 10, 1)), 25 * 60 * 60 * 1000)
  } finally {
    if (previousTz === undefined) delete process.env.TZ
    else process.env.TZ = previousTz
  }
})

test('窗口持续可见时在午夜整点通知一次', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 23, 59, 59, 500))
  watcher.advance(499)
  assert.deepEqual(watcher.changes, [])
  watcher.advance(1)
  assert.deepEqual(watcher.changes, ['2026-12-05'])
  watcher.advance(30_000)
  assert.deepEqual(watcher.changes, ['2026-12-05'])
})

test('时钟前进后获得焦点会立即同步，后续可见和兜底触发不再通知跨天', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 20))
  watcher.setTime(new Date(2026, 11, 6, 8))
  watcher.focusTarget.dispatchEvent(new Event('focus'))
  assert.deepEqual(watcher.changes, ['2026-12-06'])
  watcher.visibilityTarget.dispatchEvent(new Event('visibilitychange'))
  watcher.advance(30_000)
  watcher.focusTarget.dispatchEvent(new Event('focus'))
  assert.deepEqual(watcher.changes, ['2026-12-06'])
  assert.equal(watcher.onSameDayVisible.mock.callCount(), 1)
})

test('锁屏后恢复可见时即使没有焦点事件也会同步', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 20))
  watcher.setTime(new Date(2026, 11, 5, 8))
  watcher.visibilityTarget.visibilityState = 'hidden'
  watcher.visibilityTarget.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(watcher.changes, [])
  watcher.visibilityTarget.visibilityState = 'visible'
  watcher.visibilityTarget.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(watcher.changes, ['2026-12-05'])
  assert.equal(watcher.onSameDayVisible.mock.callCount(), 0)
})

test('休眠跨天后没有窗口事件且原午夜定时未到期时，由定期检查兜底', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 20))
  watcher.setTime(new Date(2026, 11, 5, 8))
  watcher.advance(29_999)
  assert.deepEqual(watcher.changes, [])
  watcher.advance(1)
  assert.deepEqual(watcher.changes, ['2026-12-05'])
})

test('当天内调快时钟后重算午夜定时', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 20))
  watcher.setTime(new Date(2026, 11, 4, 23, 59, 29, 500))
  watcher.advance(30_000)
  assert.deepEqual(watcher.changes, [])
  watcher.advance(500)
  assert.deepEqual(watcher.changes, ['2026-12-05'])
})

test('外部数据刷新已同步日期时，不重复触发跨天回调', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 23, 59, 59))
  watcher.setObservedDay('2026-12-05')
  watcher.advance(1000)
  watcher.focusTarget.dispatchEvent(new Event('focus'))
  assert.deepEqual(watcher.changes, [])
})

test('销毁后取消午夜定时和定期检查，并移除窗口事件监听', (t) => {
  const watcher = startWatcher(t, new Date(2026, 11, 4, 23, 59, 59))
  watcher.stop()
  watcher.visibilityTarget.dispatchEvent(new Event('visibilitychange'))
  watcher.setTime(new Date(2026, 11, 5, 8))
  watcher.focusTarget.dispatchEvent(new Event('focus'))
  watcher.visibilityTarget.dispatchEvent(new Event('visibilitychange'))
  watcher.advance(30_000)
  assert.deepEqual(watcher.changes, [])
  assert.equal(watcher.onSameDayVisible.mock.callCount(), 0)
})

test('关闭的表单和旧默认日期随当天变化，自定义日期保留', () => {
  assert.equal(resolveDraftDate(undefined, '2026-12-04', '2026-12-05'), '2026-12-05')
  assert.equal(resolveDraftDate('2026-12-04', '2026-12-04', '2026-12-05'), '2026-12-05')
  assert.equal(resolveDraftDate('2026-12-03', '2026-12-04', '2026-12-05'), '2026-12-03')
  assert.equal(resolveDraftDate('2026-12-09', '2026-12-04', '2026-12-05'), '2026-12-09')
})
