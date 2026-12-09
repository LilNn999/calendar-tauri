import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import { syncTextareaHeight } from './textarea.ts'

function mockTextarea(t: TestContext, boxSizing: string, borderTopWidth = '1px', borderBottomWidth = '1px') {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { getComputedStyle: () => ({ boxSizing, borderTopWidth, borderBottomWidth }) },
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })

  const layout = { contentHeight: 48 }
  const style = { height: '' }
  const el = {
    style,
    get scrollHeight() {
      assert.equal(style.height, 'auto', '测量前应重置旧高度')
      return layout.contentHeight
    },
  } as HTMLTextAreaElement
  return { el, layout }
}

test('border-box 高度包含上下边框', (t) => {
  const { el } = mockTextarea(t, 'border-box')
  syncTextareaHeight(el)
  assert.equal(el.style.height, '50px')
})

test('content-box 高度直接使用 scrollHeight', (t) => {
  const { el } = mockTextarea(t, 'content-box')
  syncTextareaHeight(el)
  assert.equal(el.style.height, '48px')
})

test('含小数边框时将总高度向上取整', (t) => {
  const { el } = mockTextarea(t, 'border-box', '0.6px', '0.6px')
  syncTextareaHeight(el)
  assert.equal(el.style.height, '50px')
})

test('无法解析的边框宽度按零计算', (t) => {
  const { el } = mockTextarea(t, 'border-box', '', '1px')
  syncTextareaHeight(el)
  assert.equal(el.style.height, '49px')
})

test('删减文字后重置测量高度并回缩', (t) => {
  const { el, layout } = mockTextarea(t, 'border-box')
  syncTextareaHeight(el)
  assert.equal(el.style.height, '50px')

  layout.contentHeight = 24
  syncTextareaHeight(el)
  assert.equal(el.style.height, '26px')
})

test('标题输入框尚未挂载时直接返回', () => {
  assert.doesNotThrow(() => syncTextareaHeight(null))
})

test('编辑弹窗打开时回填标题，打开和标题变化时都同步高度', () => {
  const source = readFileSync(new URL('../components/tasks/TaskEditDialog.tsx', import.meta.url), 'utf8')
  const layoutEffects = [...source.matchAll(/useLayoutEffect\(\(\) => \{([\s\S]*?)\},\s*\[([^\]]*)\]\)/g)]

  const formSync = layoutEffects.find(([, , deps]) => /^\s*open,\s*task\s*$/.test(deps))?.[1]
  assert.ok(formSync, '打开同一任务时也应重新回填表单')
  assert.match(formSync, /setTitle\(task\.title\)/)

  const heightSync = layoutEffects.find(([, , deps]) => /^\s*open,\s*title\s*$/.test(deps))?.[1]
  assert.ok(heightSync, '标题测量应随弹窗打开和标题变化触发')
  assert.match(heightSync, /if \(!open\) return\s+syncTextareaHeight\(titleRef\.current\)/)
  assert.match(heightSync, /requestAnimationFrame\(\(\) => syncTextareaHeight\(titleRef\.current\)\)/)
  assert.match(heightSync, /cancelAnimationFrame\(/)
  assert.match(source, /<textarea\s+ref=\{titleRef\}/)
})
