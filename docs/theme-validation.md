# 12 套主题浏览器验收

在宿主机从仓库根目录启动生产构建预览。

```powershell
npm run build
npm run preview -- --host 127.0.0.1 --strictPort
```

用 Edge 或 Chrome 打开主界面 `http://127.0.0.1:4173/`，悬浮窗预览为 `http://127.0.0.1:4173/?preview=floating`。在主界面的「换肤与外观」依次选择极简留白、新拟态、温暖原木、新年中国红、报纸印刷、蒸汽波，分别检验浅色和深色。悬浮窗预览从同源存储读取当前主题，切换后可刷新该页。

1. 在「编辑任务」和「新建任务」打开截止日期，选中另一日期后核对输入值。将任务设为重复，核对重复截止日期与最小日期限制。编辑已有循环实例并选择「此后全部」，核对新的重复截止日期。
2. 在「打卡任务」打开开始和结束日期。用时间型打卡验证时钟按钮，并核对主界面与悬浮窗各显示一个时间图标。浏览器悬浮窗的预览数据需要单独准备。将悬浮窗预览调到 260 像素宽，核对添加日程时日期文本、图标与优先级选择框的布局。
3. 用鼠标悬停，再用 Tab 与 Enter 操作日期和时间图标。检查指针、焦点及原生面板配色，随后打开项目、优先级等原生下拉框核对配色。在 Windows WebView2 中复核面板的打开、选值和收起行为。
4. 检查中国红浅色标题栏、原木浅色标题栏与悬浮窗、报纸深色标题栏的普通、悬停和激活态。勾选任务、子任务与打卡，检查月视图、周视图、日详情、任务总览和悬浮窗的完成图标以及取消完成后的显示。

在浏览器悬浮窗预览的 DevTools 控制台创建时间型打卡。记录存在于当前页面内存，刷新后可以重新创建。

```js
await window.electronAPI.invoke('checkins:createDef', { name: '验收用时间打卡', type: 'time' })
document.dispatchEvent(new Event('visibilitychange'))
```

在主界面或悬浮窗的 DevTools 控制台检查根元素和可见字段的浏览器计算值。

```js
const controls = document.querySelectorAll('input[type="date"], input[type="time"], select')
console.table([document.documentElement, ...controls].map((node) => ({
  control: node.getAttribute('aria-label') ?? node.tagName,
  colorScheme: getComputedStyle(node).colorScheme,
})))
```

浅色应显示 `light`，深色应显示 `dark`。温暖原木浅色在深色侧栏和悬浮窗中使用浅色输入面，字段仍应显示 `light`。
