import React from 'react'
import ReactDOM from 'react-dom/client'
import { ThemeProvider } from '@/lib/theme'
import { ToastProvider } from '@/components/ui/toast'
import { initBridge } from '@/lib/ipc-bridge'
import { isTauri } from '@/lib/db'
import { App } from '@/App'
import FloatingApp from '@/FloatingApp'
import ReceiptPrinterApp from '@/receipt/ReceiptPrinterApp'
import ReceiptCardApp from '@/receipt/ReceiptCardApp'
import ReceiptStackApp from '@/receipt/ReceiptStackApp'
import { useProjectStore } from '@/store/useProjectStore'
import { useReceiptStore } from '@/store/useReceiptStore'
import { receiptsApi } from '@/api'
import './styles/globals.css'

async function bootstrap() {
  // 初始化数据层与 electronAPI 桥接（浏览器环境降级为内存实现）
  await initBridge()
  await useProjectStore.getState().initialize()

  const previewParam = new URLSearchParams(window.location.search).get('preview')
  let windowLabel = previewParam === 'floating'
    ? 'floating'
    : previewParam === 'receipt-printer'
      ? 'receipt-printer'
      : previewParam === 'receipt-stack'
        ? 'receipt-stack'
        : previewParam?.startsWith('receipt-')
          ? previewParam
          : 'main'

  if (isTauri) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      windowLabel = getCurrentWindow().label
    } catch {
      windowLabel = 'main'
    }
  }

  // 主窗口启动时自动恢复上次贴在桌面的未归档小票、小票叠及常驻打印机
  if (windowLabel === 'main') {
    void useReceiptStore.getState().restoreDesktopWindows()
  }

  // 应用内快捷键兜底：即使系统全局热键 Alt+R 被显卡驱动或另一实例占用，焦点在应用内时仍可一键呼出/隐藏打印机
  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyR' && !e.repeat) {
      e.preventDefault()
      void receiptsApi.togglePrinter().catch(() => {})
    }
  })

  const cardMatch = /^receipt-(\d+)$/.exec(windowLabel)
  const rootNode = windowLabel === 'floating'
    ? <FloatingApp />
    : windowLabel === 'receipt-printer'
      ? <ReceiptPrinterApp />
      : windowLabel === 'receipt-stack'
        ? <ReceiptStackApp />
        : cardMatch
          ? <ReceiptCardApp receiptId={Number(cardMatch[1])} />
          : <App />

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <ToastProvider>
          {rootNode}
        </ToastProvider>
      </ThemeProvider>
    </React.StrictMode>
  )
}

void bootstrap().catch((error: unknown) => {
  console.error('日历初始化失败:', error)
  const root = document.getElementById('root')
  if (root) root.textContent = error instanceof Error ? error.message : '无法读取本地数据，请关闭日历后重新打开'
})
