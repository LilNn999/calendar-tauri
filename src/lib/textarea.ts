export function syncTextareaHeight(el: HTMLTextAreaElement | null): void {
  if (!el) return
  el.style.height = 'auto'

  const { boxSizing, borderTopWidth, borderBottomWidth } = window.getComputedStyle(el)
  const borderY = boxSizing === 'border-box'
    ? (parseFloat(borderTopWidth) || 0) + (parseFloat(borderBottomWidth) || 0)
    : 0
  const height = Math.ceil(el.scrollHeight + borderY)
  el.style.height = `${height}px`
}
