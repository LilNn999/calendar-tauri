import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SKIN_OPTIONS } from './skin.ts'

type Color = [red: number, green: number, blue: number, alpha: number]
type Properties = Map<string, string>

const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rules = new Map(
  Array.from(css.matchAll(/^([^\s{}][^{}\n]*?)\s*\{([^{}]*)\}/gm), ([, selector, body]) => [
    selector.trim(),
    new Map(Array.from(body.matchAll(/([\w-]+):\s*([^;]+);/g), ([, name, value]) => [name, value.trim()])),
  ]),
)

function rule(selector: string): Properties {
  const properties = rules.get(selector)
  assert.ok(properties, `缺少 ${selector}`)
  return properties
}

function resolveValue(properties: Properties, value: string): string {
  return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const replacement = properties.get(name)
    assert.ok(replacement, `缺少 ${name}`)
    return resolveValue(properties, replacement)
  })
}

function parseColor(value: string): Color {
  if (value === 'transparent') return [0, 0, 0, 0]
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    const rgb = value.slice(1).match(/../g)!.map((channel) => parseInt(channel, 16) / 255)
    return [rgb[0]!, rgb[1]!, rgb[2]!, 1]
  }
  if (/^rgba?\(/i.test(value)) {
    const [red, green, blue, alpha = 1] = value.slice(value.indexOf('(') + 1, -1).split(/[\s,/]+/).map(Number)
    assert.ok(red !== undefined && green !== undefined && blue !== undefined && [red, green, blue, alpha].every(Number.isFinite), value)
    return [red / 255, green / 255, blue / 255, alpha]
  }

  const hsl = /^(?:hsl\()?([\d.]+) ([\d.]+)% ([\d.]+)%(?:\s*\/\s*([\d.]+))?\)?$/.exec(value)
  assert.ok(hsl, `未识别的颜色 ${value}`)
  const [, hue, saturation, lightness, alpha = '1'] = hsl
  const light = Number(lightness) / 100
  const chroma = Number(saturation) / 100 * Math.min(light, 1 - light)
  const channel = (offset: number) => {
    const k = (offset + Number(hue) / 30) % 12
    return light - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4), Number(alpha)]
}

function themeColors(properties: Properties, name: string): Color[] {
  const value = resolveValue(properties, `var(--${name})`)
  const stops = value.startsWith('linear-gradient(') ? value.match(/#[0-9a-f]{6}\b/gi) : [value]
  assert.ok(stops?.length, `缺少 ${name} 的颜色`)
  return stops.map(parseColor)
}

function composite([red, green, blue, alpha]: Color, background: Color): Color {
  assert.equal(background[3], 1, '底色必须先与其下方表面合成')
  return [
    red * alpha + background[0] * (1 - alpha),
    green * alpha + background[1] * (1 - alpha),
    blue * alpha + background[2] * (1 - alpha),
    1,
  ]
}

function withOpacity([red, green, blue, alpha]: Color, opacity: number): Color {
  return [red, green, blue, alpha * opacity]
}

function luminance([red, green, blue]: Color): number {
  const linear = (channel: number) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

function contrast(foreground: Color, background: Color): number {
  const a = luminance(composite(foreground, background))
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

test('WCAG 对比度计算覆盖纯色与透明叠色', () => {
  const black = parseColor('#000000')
  const white = parseColor('#ffffff')
  assert.equal(contrast(black, white), 21)
  assert.equal(contrast(white, white), 1)
  assert.ok(Math.abs(contrast(withOpacity(black, 0.5), white) - 3.97665) < 0.00001)
  assert.ok(Math.abs(contrast(parseColor('#777777'), white) - 4.47809) < 0.00001)
})

for (const { value: skin, className } of SKIN_OPTIONS) {
  for (const mode of ['light', 'dark'] as const) {
    const dark = mode === 'dark'
    const skinRules = skin === 'minimal' ? [] : [rule(`.${className}`), ...(dark ? [rule(`.dark.${className}`)] : [])]
    const properties = new Map([...rule(':root'), ...(dark ? rule('.dark') : []), ...skinRules.flatMap((item) => [...item])])

    test(`${skin}/${mode} 原生配色模式`, () => {
      assert.equal(properties.get('color-scheme'), mode)
    })

    test(`${skin}/${mode} 图标、按钮及表面通过对比度检查`, () => {
      const failures: string[] = []
      const colors = (token: string) => themeColors(properties, token)
      const color = (token: string) => colors(token)[0]!
      const surface = (token: string, backdrop = color('background'), opacity = 1) =>
        colors(token).map((swatch) => composite(withOpacity(swatch, opacity), backdrop))
      const grid = color('calendar-grid-bg')
      const cells = ['cell-bg', 'cell-dim-bg', 'cell-today-bg', 'day-selected'].flatMap((token) => surface(token, grid))
      const check = (label: string, foregrounds: string[], backgrounds: Color[], minimum = 4.5) => {
        for (const foreground of foregrounds) {
          const ratio = Math.min(...backgrounds.map((background) => contrast(color(foreground), background)))
          if (ratio < minimum) failures.push(`${label} / --${foreground} ${ratio.toFixed(2)}:1 < ${minimum}:1`)
        }
      }

      for (const token of ['primary', 'success', 'destructive', 'accent']) {
        if (properties.has(`--${token}-foreground`)) {
          check(token, [`${token}-foreground`], surface(token))
        } else {
          failures.push(`缺少 --${token}-foreground`)
        }
      }

      check('原生选择器和选择按钮', ['control-fg', 'control-muted-foreground'], surface('surface-inset'))
      check('选择按钮悬停及控件激活', ['action-foreground'], [...surface('control-hover-bg'), ...surface('control-bg')])
      check('正文及弹窗', ['foreground', 'muted-foreground'], [
        ...surface('background'), ...surface('card'), ...surface('popover'), ...surface('surface-raised'),
      ])
      check('标题栏', ['header-foreground', 'header-muted-foreground'], surface('header-bg'))
      check('侧栏', ['panel-foreground', 'panel-muted-foreground'], surface('panel-bg'))
      check('悬浮窗', ['widget-foreground', 'widget-muted-foreground'], surface('widget-bg'))
      check('侧栏标签', ['control-fg', 'control-muted-foreground'], surface('surface-subtle', color('panel-bg'), 0.8))
      check('悬浮窗标题栏', ['control-fg', 'control-muted-foreground'], surface('surface-subtle', color('widget-bg'), 0.7))
      check('悬浮窗透明度栏', ['control-muted-foreground'], surface('surface-subtle', color('widget-bg'), 0.8))
      check('关闭、归档与删除悬停', ['destructive'], [
        ...surface('destructive', color('surface-raised'), 0.1),
        ...surface('destructive', color('surface-inset'), 0.1),
      ], 3)
      check('通知关闭按钮', ['muted-foreground', 'action-foreground'], [
        ...surface('surface-raised'),
        ...surface('success', color('surface-raised'), 0.1),
        ...surface('destructive', color('surface-raised'), 0.1),
      ], 3)
      check('浅底激活按钮与弹出菜单选中项', ['action-foreground'], [
        ...surface('primary', color('surface-raised'), 0.15),
        ...surface('primary', color('surface-inset'), 0.2),
        ...surface('accent', color('surface-raised'), 0.5),
      ])
      check('日历格图标与操作', ['action-foreground', 'muted-foreground', 'term-fg'], cells, 3)
      check('提醒和连续打卡图标', ['warning-fg'], surface('warning', color('surface-raised'), 0.2))
      check('打卡卡片图标', ['checkin-fg', 'task-done-fg'], [
        ...cells.flatMap((cell) => surface('checkin-bg', cell)),
        ...surface('checkin-bg', color('panel-bg'), 0.7),
        ...surface('checkin-bg', color('widget-bg'), 0.6),
      ], 3)
      for (const priority of ['high', 'medium', 'low', 'none', 'done', 'failed']) {
        const foreground = `task-${priority}-fg`
        const background = `task-${priority}-bg`
        const cards = [...cells, color('widget-bg'), color('panel-bg'), color('surface-raised')].flatMap((base) => surface(background, base))
        check(`任务卡片 ${priority}`, [foreground], cards, 3)
        check(`任务卡片 ${priority} 空心复选框`, [foreground], cards.map((card) => composite(withOpacity(color(foreground), 0.1), card)), 3)
      }
      for (const token of ['holiday', 'makeup', 'task-done']) {
        check(`月度天数统计 ${token}`, [`${token}-fg`], surface(`${token}-bg`, color('surface-raised')), 3)
      }
      for (const token of ['holiday', 'makeup']) {
        check(`日历角标 ${token}`, [`${token}-fg`], cells.flatMap((cell) => [cell, ...surface(`${token}-bg`, cell)]), 3)
      }

      for (const [section, background, prefix] of [
        ['标题栏', 'header-bg', 'header'],
        ['侧栏', 'panel-bg', 'panel'],
        ['悬浮窗', 'widget-bg', 'widget'],
      ]) {
        const activeToken = `${prefix}-active-foreground`
        const hoverToken = `${prefix}-action-bg`
        if (!properties.has(`--${activeToken}`) || !properties.has(`--${hoverToken}`)) {
          failures.push(`${section}缺少表面交互令牌`)
          continue
        }
        const base = surface(background)
        const hover = base.flatMap((swatch) => surface(hoverToken, swatch))
        check(`${section}交互`, [activeToken], [...base, ...hover])
      }

      assert.deepEqual(failures, [])
    })
  }
}
