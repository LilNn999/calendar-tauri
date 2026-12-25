import { useState, useEffect } from 'react'
import { TabBar } from '@/components/layout/TabBar'
import { CalendarPage } from '@/pages/CalendarPage'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { ReceiptWallPage } from '@/pages/ReceiptWallPage'
import { AchievementToastListener } from '@/components/streaks/AchievementToast'
import { WhatsNewDialog } from '@/components/layout/WhatsNewDialog'
import { Maximize, X } from 'lucide-react'
import { IPC } from '@shared/ipc-channels'
import { systemApi } from '@/api'
import { useProjectStore } from '@/store/useProjectStore'
import { useUIStore } from '@/store/useUIStore'
import { scopeKey } from '@/lib/projects'

export type TabId = 'calendar' | 'analytics' | 'receipts'

export function App() {
  const workspaceKey = useProjectStore((state) => scopeKey(state.selectedScope))
  useEffect(() => {
    useUIStore.getState().setSidebarOpen(false)
    useUIStore.getState().setDetailPopupDate(null)
  }, [workspaceKey])
  const [activeTab, setActiveTab] = useState<TabId>('calendar')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showFullscreenBanner, setShowFullscreenBanner] = useState(false)

  useEffect(() => {
    const unsub = window.electronAPI.on(IPC.PUSH_FULLSCREEN_CHANGED, (entering: unknown) => {
      const fs = Boolean(entering)
      setIsFullscreen(fs)
      if (fs) {
        setShowFullscreenBanner(true)
        // 5秒后自动隐藏提示横幅
        setTimeout(() => setShowFullscreenBanner(false), 5000)
      } else {
        setShowFullscreenBanner(false)
      }
    })
    return () => unsub()
  }, [])

  // ESC 退出全屏
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && isFullscreen) {
        systemApi.toggleFullscreen()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isFullscreen])

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-transparent">
      <TabBar activeTab={activeTab} onTabChange={setActiveTab} />

      {/* 全屏提示横幅 */}
      {showFullscreenBanner && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-full border border-border-subtle bg-popover text-popover-foreground text-xs shadow-lg animate-in fade-in slide-in-from-top-2 duration-200">
          <Maximize className="h-3.5 w-3.5" />
          <span>已进入全屏，按 <kbd className="bg-surface-inset px-2 py-0.5 rounded-full text-control-fg text-[11px] font-mono">ESC</kbd> 退出</span>
          <button onClick={() => setShowFullscreenBanner(false)} aria-label="关闭全屏提示" className="ml-1 text-muted-foreground hover:text-action-foreground">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-hidden flex flex-col">
        {activeTab === 'calendar' ? (
          <CalendarPage key={workspaceKey} />
        ) : activeTab === 'analytics' ? (
          <AnalyticsPage key={workspaceKey} />
        ) : (
          <ReceiptWallPage key={workspaceKey} />
        )}
      </div>

      <AchievementToastListener />
      <WhatsNewDialog />
    </div>
  )
}

export default App
