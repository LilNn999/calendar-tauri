import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const src = fileURLToPath(new URL('../', import.meta.url))
const pickerPath = 'components/DateTimeInput.tsx'
const entries = readdirSync(src, { recursive: true, withFileTypes: true })
const sources = entries.filter((entry) => entry.isFile() && /\.[jt]sx$/.test(entry.name)).map((entry) => {
  const absolute = path.join(entry.parentPath, entry.name)
  const relative = path.relative(src, absolute).split(path.sep).join('/')
  return [relative, readFileSync(absolute, 'utf8')] as const
})

const expectedPickers = {
  'components/checkins/TimeCheckin.tsx': ['time'],
  'components/sidebar/CheckinPanel.tsx': ['date', 'date'],
  'components/sidebar/TaskPanel.tsx': ['date'],
  'components/tasks/RecurrenceSelector.tsx': ['date'],
  'components/tasks/RecurringChangeDialog.tsx': ['date'],
  'components/tasks/TaskCreateDialog.tsx': ['date'],
  'components/tasks/TaskCreationSidebar.tsx': ['date'],
  'components/tasks/TaskEditDialog.tsx': ['date'],
  'receipt/ReceiptPaper.tsx': ['time'],
  'receipt/ReceiptPrinterApp.tsx': ['date', 'date'],
  'widget/WidgetCheckinRow.tsx': ['time'],
  'widget/WidgetShell.tsx': ['date'],
}

test('全部日期与时间输入使用单一原生选择器入口', () => {
  const found: Record<string, string[]> = {}
  const directInputs: string[] = []
  for (const [filename, source] of sources) {
    const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true)
    function visit(node: ts.Node) {
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        const tag = node.tagName.getText(file)
        const type = node.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.getText(file) === 'type')
        const value = type && ts.isJsxAttribute(type) ? type.initializer?.getText(file) : undefined
        if (value && /['"](?:date|time|datetime-local|month|week)['"]/.test(value)) {
          if (tag === 'DateTimeInput') {
            assert.match(node.attributes.getText(file), /\blabel=/, `${filename} 的选择器需要可访问名称`)
            const pickers = found[filename] ??= []
            pickers.push(value.replace(/['"]/g, ''))
          } else if (filename !== pickerPath) {
            directInputs.push(`${filename} <${tag} type=${value}>`)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  assert.deepEqual(directInputs, [])
  assert.deepEqual(found, expectedPickers)
})

test('日期和时间的自绘图标拥有专用点击区域与原生回退', () => {
  const source = readFileSync(path.join(src, pickerPath), 'utf8')
  const css = readFileSync(path.join(src, 'styles/globals.css'), 'utf8')
  assert.match(source, /type=\{type\}/)
  assert.match(source, /type === 'time' \? Clock : Calendar/)
  assert.match(source, /typeof HTMLInputElement\.prototype\.showPicker === 'function'/)
  assert.match(source, /hasPickerButton && 'native-picker-input'/)
  assert.match(source, /\{hasPickerButton && \([\s\S]*?<button[\s\S]*?type="button"[\s\S]*?onClick=\{openPicker\}/)
  assert.match(source, /showPicker\(\)/)
  assert.match(source, /\.focus\(/)
  assert.match(source, /cursor-pointer/)
  assert.match(source, /(?:hover|focus-visible):bg-control-hover-bg/)
  assert.match(css, /\.native-picker-input::-webkit-calendar-picker-indicator\s*\{\s*display:\s*none;/)
  for (const [filename, contents] of sources) {
    if (filename !== pickerPath) assert.doesNotMatch(contents, /\bshowPicker\b/, filename)
  }
})

test('四个原生下拉框使用与当前主题一致的内凹控件底色', () => {
  const selects = sources.flatMap(([filename, source]) =>
    Array.from(source.matchAll(/<select\b([\s\S]*?)<\/select>/g), ([, control]) => ({ filename, control })),
  )
  assert.equal(selects.length, 16)
  for (const { filename, control } of selects) {
    assert.match(control, /className="control-inset[^"\n]*"/, filename)
    assert.doesNotMatch(control, /colorScheme=|\[color-scheme:/, filename)
  }
  const css = readFileSync(path.join(src, 'styles/globals.css'), 'utf8')
  assert.match(css, /select\.control-inset\s*\{\s*color:\s*var\(--control-fg\)/)
})

test('主题同步以同一解析结果设置根元素类名和 color-scheme', () => {
  const theme = readFileSync(path.join(src, 'lib/theme.tsx'), 'utf8')
  assert.match(theme, /function applyClass\(theme: Theme\)[\s\S]*?const resolvedTheme = resolve\(theme\)[\s\S]*?root\.classList\.add\(resolvedTheme\)[\s\S]*?root\.style\.colorScheme = resolvedTheme/)
  assert.match(theme, /const onChange = \(\) => applyClass\('system'\)/)
})

test('完成对勾及主题按钮使用语义前景色', () => {
  const literalColors = sources.filter(([, source]) => /\b(?:text|stroke|fill)-(?:white|black)\b/.test(source))
  assert.deepEqual(literalColors.map(([filename]) => filename), [])
  for (const filename of [
    'components/calendar/DayCellItem.tsx',
    'components/sidebar/TaskOverviewPanel.tsx',
    'components/tasks/SubtaskInputList.tsx',
    'widget/WidgetTaskList.tsx',
  ]) {
    const source = readFileSync(path.join(src, filename), 'utf8')
    assert.match(source, /bg-success/)
    assert.match(source, /text-success-foreground/)
  }
  const source = (filename: string) => readFileSync(path.join(src, filename), 'utf8')
  assert.match(source('components/streaks/StreakBadge.tsx'), /bg-primary text-primary-foreground/)
  assert.match(source('components/layout/WindowControls.tsx'), /hover:bg-destructive hover:text-destructive-foreground/)
})

test('标题栏与悬浮窗的操作按钮使用表面前景色', () => {
  const source = (filename: string) => readFileSync(path.join(src, filename), 'utf8')
  for (const filename of [
    'components/layout/TabBar.tsx', 'components/layout/WindowControls.tsx', 'components/layout/SkinSwitcher.tsx',
    'components/calendar/CalendarHeader.tsx', 'components/calendar/MonthlyDayStatsPopover.tsx',
    'components/projects/ProjectSwitcher.tsx', 'components/sidebar/TaskOverviewPanel.tsx', 'widget/WidgetShell.tsx',
  ]) {
    assert.match(source(filename), /\bsurface-action\b/, filename)
  }
  assert.match(source('components/layout/TabBar.tsx'), /bg-header-active-foreground/)
  assert.match(source('widget/WidgetShell.tsx'), /widget-toolbar bg-surface-subtle\/70/)
  assert.match(source('widget/WidgetShell.tsx'), /aria-pressed=\{alwaysOnTop\}[\s\S]*?className="surface-action/)
})
