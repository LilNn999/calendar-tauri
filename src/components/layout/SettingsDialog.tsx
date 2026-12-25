import { useState, useEffect, type CSSProperties } from 'react'
import { Power, Maximize, Minimize2, ZoomIn, ZoomOut, RefreshCw, LogOut, Sparkles, Info, ReceiptText } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { systemApi } from '@/api'
import { WhatsNewDialog } from '@/components/layout/WhatsNewDialog'
import { useReceiptStore } from '@/store/useReceiptStore'
import {
  RECEIPT_ARCHIVE_EFFECT_LABELS,
  RECEIPT_PAPER_PALETTE,
  RECEIPT_STYLE_LABELS,
  type ReceiptArchiveEffect,
  type ReceiptStylePreset,
} from '@/lib/receipts'
import { ReceiptArchiveStage } from '@/receipt/ReceiptArchiveStage'
import '@/styles/receipt.css'

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const [autoLaunch, setAutoLaunch] = useState(false)
  const [autoLaunchLoading, setAutoLaunchLoading] = useState(false)
  const [showWhatsNew, setShowWhatsNew] = useState(false)
  const [appVersion, setAppVersion] = useState('')
  const [previewEffect, setPreviewEffect] = useState<ReceiptArchiveEffect | null>(null)
  const [previewRunKey, setPreviewRunKey] = useState(0)
  const { prefs: receiptPrefs, initialize: initReceipts, savePrefs: saveReceiptPrefs } = useReceiptStore()

  useEffect(() => {
    if (open) {
      window.electronAPI.invoke('system:getAutoLaunch').then((v: unknown) => setAutoLaunch(Boolean(v)))
      systemApi.getAppVersion().then(setAppVersion).catch(() => {})
      void initReceipts()
    }
  }, [open, initReceipts])

  const handleAutoLaunchToggle = async (checked: boolean) => {
    setAutoLaunchLoading(true)
    try {
      await window.electronAPI.invoke('system:toggleAutoLaunch', checked)
      setAutoLaunch(checked)
    } finally {
      setAutoLaunchLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onClose={() => onOpenChange(false)}>
        <DialogHeader>
          <DialogTitle>设置</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-6 px-6 pb-6 pt-2 max-h-[75vh] overflow-y-auto">
          {/* 系统 */}
          <section className="flex flex-col gap-3">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
              <Power className="h-3.5 w-3.5" />
              系统
            </h4>
            <div className="card-elevated rounded-2xl divide-y divide-border/50">
              <div className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm font-medium">开机自动启动</p>
                  <p className="text-xs text-muted-foreground mt-0.5">登录后自动在后台运行</p>
                </div>
                <Switch
                  checked={autoLaunch}
                  onCheckedChange={handleAutoLaunchToggle}
                  disabled={autoLaunchLoading}
                />
              </div>
            </div>
          </section>

          {/* 桌面热敏小票 */}
          <section className="flex flex-col gap-3">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
              <ReceiptText className="h-3.5 w-3.5" />
              热敏小票（Alt+R 呼出）
            </h4>
            <div className="card-elevated rounded-2xl divide-y divide-border/50">
              <div className="flex items-center justify-between px-4 py-2.5">
                <div>
                  <p className="text-sm font-medium">打印机常驻桌面</p>
                  <p className="text-xs text-muted-foreground">关闭后默认按需呼出，撕票后自动收起</p>
                </div>
                <Switch
                  checked={receiptPrefs.printerPinnedToDesktop}
                  onCheckedChange={(v) => void saveReceiptPrefs({ printerPinnedToDesktop: v })}
                />
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <div>
                  <p className="text-sm font-medium">桌面右下角显示小票叠</p>
                  <p className="text-xs text-muted-foreground">默认常驻桌面右下角收纳小票，关闭后仅在顶部「小票墙」查看</p>
                </div>
                <Switch
                  checked={receiptPrefs.showDesktopStack}
                  onCheckedChange={(v) => void saveReceiptPrefs({ showDesktopStack: v })}
                />
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <div>
                  <p className="text-sm font-medium">默认联动当前日历皮肤</p>
                  <p className="text-xs text-muted-foreground">打印机、小票叠与新打小票自动跟随当前日历皮肤配色</p>
                </div>
                <Switch
                  checked={receiptPrefs.followSkin}
                  onCheckedChange={(v) => void saveReceiptPrefs({ followSkin: v })}
                />
              </div>
              <div className="px-4 py-2.5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">归档完成特效</p>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={receiptPrefs.archiveEffect}
                      onChange={(e) => {
                        const next = e.target.value as ReceiptArchiveEffect
                        void saveReceiptPrefs({ archiveEffect: next })
                        if (previewEffect) {
                          setPreviewEffect(next)
                          setPreviewRunKey((n) => n + 1)
                        }
                      }}
                      className="control-inset h-8 px-2 rounded-lg border border-border text-xs outline-none"
                    >
                      {(Object.keys(RECEIPT_ARCHIVE_EFFECT_LABELS) as ReceiptArchiveEffect[]).map((k) => (
                        <option key={k} value={k}>{RECEIPT_ARCHIVE_EFFECT_LABELS[k]}</option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 rounded-lg text-xs"
                      onClick={() => {
                        setPreviewEffect(receiptPrefs.archiveEffect)
                        setPreviewRunKey((n) => n + 1)
                      }}
                    >
                      试看
                    </Button>
                  </div>
                </div>
                {previewEffect && (
                  <div className="rounded-xl border border-dashed border-border-subtle bg-surface-inset/70 py-4 px-3 flex flex-col items-center justify-center overflow-hidden min-h-[168px]">
                    <ReceiptArchiveStage
                      key={previewRunKey}
                      effect={previewEffect}
                      paperBg={(RECEIPT_PAPER_PALETTE[receiptPrefs.paperColor] ?? RECEIPT_PAPER_PALETTE.cream).bg}
                      paperInk={(RECEIPT_PAPER_PALETTE[receiptPrefs.paperColor] ?? RECEIPT_PAPER_PALETTE.cream).ink}
                      soundEnabled={receiptPrefs.soundEnabled}
                      onComplete={() => {
                        window.setTimeout(() => setPreviewEffect(null), 180)
                      }}
                    >
                      <div
                        className="rn-card rn-style-retro-pos rn-font-mono w-[186px]"
                        style={{
                          '--rn-paper-bg': (RECEIPT_PAPER_PALETTE[receiptPrefs.paperColor] ?? RECEIPT_PAPER_PALETTE.cream).bg,
                          '--rn-paper-ink': (RECEIPT_PAPER_PALETTE[receiptPrefs.paperColor] ?? RECEIPT_PAPER_PALETTE.cream).ink,
                          '--rn-paper-rule': (RECEIPT_PAPER_PALETTE[receiptPrefs.paperColor] ?? RECEIPT_PAPER_PALETTE.cream).rule,
                        } as CSSProperties}
                      >
                        <span className="rn-edge rn-edge-top" />
                        <div className="rn-sheet !py-2.5 !px-3 text-[10.5px]">
                          <div className="font-bold text-center border-b border-dashed pb-1 mb-1">今日行动小票</div>
                          <div className="opacity-70 line-through">☑ 完成周报整理</div>
                          <div className="opacity-70 line-through">☑ 每日打卡 · 阅读</div>
                          <div className="text-[9px] text-center opacity-55 mt-1.5">RN-PREVIEW-0001</div>
                        </div>
                        <span className="rn-edge rn-edge-bottom" />
                      </div>
                    </ReceiptArchiveStage>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between px-4 py-2.5 gap-3">
                <p className="text-sm font-medium">默认小票版式</p>
                <select
                  value={receiptPrefs.stylePreset}
                  onChange={(e) => void saveReceiptPrefs({ followSkin: false, stylePreset: e.target.value as ReceiptStylePreset })}
                  className="control-inset h-8 px-2 rounded-lg border border-border text-xs outline-none"
                >
                  {(Object.keys(RECEIPT_STYLE_LABELS) as ReceiptStylePreset[]).map((k) => (
                    <option key={k} value={k}>{RECEIPT_STYLE_LABELS[k]}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <p className="text-sm font-medium">走纸与撕纸音效</p>
                <Switch
                  checked={receiptPrefs.soundEnabled}
                  onCheckedChange={(v) => void saveReceiptPrefs({ soundEnabled: v })}
                />
              </div>
              <div className="flex items-center justify-between px-4 py-2.5 gap-3">
                <p className="text-sm font-medium">桌面同屏小票上限</p>
                <select
                  value={receiptPrefs.maxOpenDesktopReceipts}
                  onChange={(e) => void saveReceiptPrefs({ maxOpenDesktopReceipts: Number(e.target.value) })}
                  className="control-inset h-8 px-2 rounded-lg border border-border text-xs outline-none"
                >
                  {[4, 6, 8, 10, 12].map((n) => <option key={n} value={n}>{n} 张</option>)}
                </select>
              </div>
            </div>
          </section>

          {/* 窗口控制 */}
          <section className="flex flex-col gap-3">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
              <Maximize className="h-3.5 w-3.5" />
              窗口
            </h4>
            <div className="grid grid-cols-3 gap-2">
              <Button
                variant="outline"
                size="sm"
                className="flex flex-col items-center gap-1.5 h-auto py-2.5 rounded-2xl text-xs"
                onClick={() => { systemApi.toggleFullscreen(); onOpenChange(false) }}
              >
                <Maximize className="h-4 w-4" />
                全屏
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="flex flex-col items-center gap-1.5 h-auto py-2.5 rounded-2xl text-xs"
                onClick={() => { systemApi.minimizeToTray(); onOpenChange(false) }}
              >
                <Minimize2 className="h-4 w-4" />
                最小化
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="flex flex-col items-center gap-1.5 h-auto py-2.5 rounded-2xl text-xs"
                onClick={() => { window.location.reload() }}
              >
                <RefreshCw className="h-4 w-4" />
                重新加载
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Button
                variant="outline"
                size="sm"
                className="flex flex-col items-center gap-1.5 h-auto py-2.5 rounded-2xl text-xs"
                onClick={() => systemApi.zoomIn()}
              >
                <ZoomIn className="h-4 w-4" />
                放大
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="flex flex-col items-center gap-1.5 h-auto py-2.5 rounded-2xl text-xs"
                onClick={() => systemApi.zoomReset()}
              >
                <RefreshCw className="h-4 w-4" />
                原始大小
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="flex flex-col items-center gap-1.5 h-auto py-2.5 rounded-2xl text-xs"
                onClick={() => systemApi.zoomOut()}
              >
                <ZoomOut className="h-4 w-4" />
                缩小
              </Button>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full rounded-xl text-xs text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
              onClick={() => systemApi.quit()}
            >
              <LogOut className="h-3.5 w-3.5 mr-1.5" />
              退出应用
            </Button>
          </section>

          {/* 关于 */}
          <section className="flex flex-col gap-3">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5" />
              关于
            </h4>
            <div className="card-elevated rounded-2xl divide-y divide-border/50">
              <div className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm font-medium">日历 v{appVersion}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">本地数据存储 · 隐私优先</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-lg text-xs"
                  onClick={() => setShowWhatsNew(true)}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  更新公告
                </Button>
              </div>
            </div>
          </section>

          <WhatsNewDialog open={showWhatsNew} onOpenChange={setShowWhatsNew} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
