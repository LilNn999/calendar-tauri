import { create } from 'zustand'
import { receiptsApi } from '@/api'
import { IPC } from '@shared/ipc-channels'
import { isTauri } from '@/lib/db'
import {
  DEFAULT_RECEIPT_PREFS,
  receiptCardOuterWidth,
  selectDesktopOverflowVictim,
  type CreateReceiptPayload,
  type ReceiptArchiveEffect,
  type ReceiptNote,
  type ReceiptPrefs,
  type UpdateReceiptPayload,
} from '@/lib/receipts'

interface ReceiptState {
  receipts: ReceiptNote[]
  prefs: ReceiptPrefs
  loading: boolean
  initialized: boolean
  initialize: () => Promise<void>
  refresh: () => Promise<void>
  restoreDesktopWindows: () => Promise<void>
  savePrefs: (patch: Partial<ReceiptPrefs>) => Promise<ReceiptPrefs>
  createAndOpenReceipt: (payload: CreateReceiptPayload) => Promise<{ receipt: ReceiptNote; overflowedTitle: string | null }>
  updateReceipt: (id: number, patch: UpdateReceiptPayload) => Promise<ReceiptNote | null>
  archiveReceipt: (id: number, effect?: ReceiptArchiveEffect) => Promise<void>
  moveToStack: (id: number) => Promise<void>
  repinToDesktop: (id: number) => Promise<void>
  scatterStackToDesktop: () => Promise<void>
  gatherDesktopToStack: () => Promise<void>
  deleteReceipt: (id: number) => Promise<void>
  commitFreeformToCalendar: (id: number) => Promise<number>
}

let listenerBound = false

async function openNativeCard(r: ReceiptNote, prefs: ReceiptPrefs) {
  if (!isTauri) return
  const width = receiptCardOuterWidth(r.paperWidth ?? prefs.paperWidth)
  await receiptsApi.openCardWindow({
    id: r.id,
    width,
    height: 420,
    posX: r.posX,
    posY: r.posY,
    alwaysOnTop: r.alwaysOnTop,
  })
}

async function syncStackVisibility(receipts: ReceiptNote[]) {
  if (!isTauri) return
  const hasStacked = receipts.some((r) => r.status === 'stacked')
  await receiptsApi.syncStackWindow(hasStacked)
}

export const useReceiptStore = create<ReceiptState>((set, get) => ({
  receipts: [],
  prefs: DEFAULT_RECEIPT_PREFS,
  loading: false,
  initialized: false,

  initialize: async () => {
    if (!listenerBound && typeof window !== 'undefined' && window.electronAPI) {
      listenerBound = true
      window.electronAPI.on(IPC.PUSH_RECEIPTS_CHANGED, () => {
        void get().refresh()
      })
    }
    await get().refresh()
    set({ initialized: true })
  },

  refresh: async () => {
    set({ loading: true })
    try {
      const [receipts, prefs] = await Promise.all([
        receiptsApi.list(),
        receiptsApi.getPrefs(),
      ])
      set({ receipts, prefs, loading: false })
    } catch (error) {
      console.error('加载桌面小票失败:', error)
      set({ loading: false })
    }
  },

  restoreDesktopWindows: async () => {
    if (!isTauri) return
    await get().initialize()
    const { receipts, prefs } = get()
    if (prefs.printerPinnedToDesktop) {
      await receiptsApi.setPrinterPinned(true).catch(() => {})
    }
    const desktop = receipts.filter((r) => r.status === 'desktop').slice(0, prefs.maxOpenDesktopReceipts)
    for (const r of desktop) {
      await openNativeCard(r, prefs).catch(() => {})
    }
    await syncStackVisibility(receipts).catch(() => {})
  },

  savePrefs: async (patch) => {
    const next = await receiptsApi.savePrefs(patch)
    set({ prefs: next })
    if (patch.printerPinnedToDesktop !== undefined && isTauri) {
      await receiptsApi.setPrinterPinned(next.printerPinnedToDesktop).catch(() => {})
    }
    return next
  },

  createAndOpenReceipt: async (payload) => {
    const { receipts, prefs } = get()
    const desktop = receipts.filter((r) => r.status === 'desktop')
    const victim = selectDesktopOverflowVictim(desktop, prefs.maxOpenDesktopReceipts)
    let overflowedTitle: string | null = null
    if (victim) {
      overflowedTitle = victim.title || `小票 #${victim.id}`
      await receiptsApi.update(victim.id, { status: 'stacked', alwaysOnTop: false })
      if (isTauri) await receiptsApi.closeCardWindow(victim.id).catch(() => {})
    }
    const created = await receiptsApi.create(payload)
    await get().refresh()
    await openNativeCard(created, get().prefs).catch(() => {})
    await syncStackVisibility(get().receipts).catch(() => {})
    return { receipt: created, overflowedTitle }
  },

  updateReceipt: async (id, patch) => {
    const updated = await receiptsApi.update(id, patch)
    if (patch.alwaysOnTop !== undefined && isTauri) {
      await receiptsApi.setCardTop(id, patch.alwaysOnTop).catch(() => {})
    }
    await get().refresh()
    return updated
  },

  archiveReceipt: async (id, effect) => {
    const eff = effect ?? get().prefs.archiveEffect
    await receiptsApi.update(id, {
      status: 'archived',
      alwaysOnTop: false,
      archiveEffect: eff,
      archivedAt: new Date().toISOString(),
    })
    if (isTauri) await receiptsApi.closeCardWindow(id).catch(() => {})
    await get().refresh()
    await syncStackVisibility(get().receipts).catch(() => {})
  },

  moveToStack: async (id) => {
    await receiptsApi.update(id, { status: 'stacked', alwaysOnTop: false })
    if (isTauri) await receiptsApi.closeCardWindow(id).catch(() => {})
    await get().refresh()
    await syncStackVisibility(get().receipts).catch(() => {})
  },

  repinToDesktop: async (id) => {
    const { receipts, prefs } = get()
    const desktop = receipts.filter((r) => r.status === 'desktop' && r.id !== id)
    const victim = selectDesktopOverflowVictim(desktop, prefs.maxOpenDesktopReceipts)
    if (victim) {
      await receiptsApi.update(victim.id, { status: 'stacked', alwaysOnTop: false })
      if (isTauri) await receiptsApi.closeCardWindow(victim.id).catch(() => {})
    }
    const updated = await receiptsApi.update(id, { status: 'desktop', archivedAt: null })
    await get().refresh()
    if (updated) await openNativeCard(updated, get().prefs).catch(() => {})
    await syncStackVisibility(get().receipts).catch(() => {})
  },

  scatterStackToDesktop: async () => {
    const { receipts, prefs } = get()
    const stacked = receipts.filter((r) => r.status === 'stacked')
    let deskCount = receipts.filter((r) => r.status === 'desktop').length
    for (const r of stacked) {
      if (deskCount >= prefs.maxOpenDesktopReceipts) break
      const updated = await receiptsApi.update(r.id, { status: 'desktop' })
      if (updated) await openNativeCard(updated, prefs).catch(() => {})
      deskCount += 1
    }
    await get().refresh()
    await syncStackVisibility(get().receipts).catch(() => {})
  },

  gatherDesktopToStack: async () => {
    const desktop = get().receipts.filter((r) => r.status === 'desktop')
    for (const r of desktop) {
      await receiptsApi.update(r.id, { status: 'stacked', alwaysOnTop: false })
      if (isTauri) await receiptsApi.closeCardWindow(r.id).catch(() => {})
    }
    await get().refresh()
    await syncStackVisibility(get().receipts).catch(() => {})
  },

  deleteReceipt: async (id) => {
    await receiptsApi.delete(id)
    if (isTauri) await receiptsApi.closeCardWindow(id).catch(() => {})
    await get().refresh()
    await syncStackVisibility(get().receipts).catch(() => {})
  },

  commitFreeformToCalendar: async (id) => {
    const res = await receiptsApi.commitFreeformToCalendar(id)
    await get().refresh()
    return res.createdCount
  },
}))
