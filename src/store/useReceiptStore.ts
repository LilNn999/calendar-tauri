import { create } from 'zustand'
import { receiptsApi } from '@/api'
import { IPC } from '@shared/ipc-channels'
import { isTauri } from '@/lib/db'
import {
  DEFAULT_RECEIPT_PREFS,
  receiptCardOuterWidth,
  runArchiveReceiptFlow,
  runDeleteReceiptFlow,
  runMoveToStackFlow,
  selectDesktopOverflowVictim,
  type CreateReceiptPayload,
  type ReceiptArchiveEffect,
  type ReceiptCardCloseFlowDeps,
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
  moveToStack: (id: number, opts?: { skipCardAnim?: boolean }) => Promise<void>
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

async function syncStackVisibility(prefs: ReceiptPrefs) {
  if (!isTauri) return
  await receiptsApi.syncStackWindow(prefs.showDesktopStack)
}

function waitMs(ms: number) {
  return new Promise<void>((resolve) => { window.setTimeout(resolve, ms) })
}

async function stackOverflowVictim(id: number) {
  if (isTauri) {
    await receiptsApi.animateCardToStack(id).catch(() => {})
    await waitMs(300)
  }
  await receiptsApi.update(id, { status: 'stacked', alwaysOnTop: false })
  if (isTauri) {
    await receiptsApi.closeCardWindow(id).catch(() => {})
  }
}

function buildCloseFlowDeps(get: () => ReceiptState): ReceiptCardCloseFlowDeps {
  return {
    isDesktopRuntime: isTauri,
    showDesktopStack: get().prefs.showDesktopStack,
    animateCardToStack: (id) => receiptsApi.animateCardToStack(id),
    waitMs,
    updateReceipt: (id, patch) => receiptsApi.update(id, patch),
    deleteReceipt: (id) => receiptsApi.delete(id),
    syncStackWindow: (visible) => receiptsApi.syncStackWindow(visible),
    notifyStackCatch: (id) => receiptsApi.notifyStackCatch(id),
    refresh: () => get().refresh(),
    closeCardWindow: (id) => receiptsApi.closeCardWindow(id),
  }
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
    await syncStackVisibility(prefs).catch(() => {})
  },

  savePrefs: async (patch) => {
    const next = await receiptsApi.savePrefs(patch)
    set({ prefs: next })
    if (patch.printerPinnedToDesktop !== undefined && isTauri) {
      await receiptsApi.setPrinterPinned(next.printerPinnedToDesktop).catch(() => {})
    }
    if (patch.showDesktopStack !== undefined && isTauri) {
      await receiptsApi.syncStackWindow(next.showDesktopStack).catch(() => {})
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
      await stackOverflowVictim(victim.id)
    }
    const created = await receiptsApi.create(payload)
    await get().refresh()
    await openNativeCard(created, get().prefs).catch(() => {})
    await syncStackVisibility(get().prefs).catch(() => {})
    if (victim && get().prefs.showDesktopStack) await receiptsApi.notifyStackCatch(victim.id).catch(() => {})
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
    await runArchiveReceiptFlow(id, eff, new Date().toISOString(), buildCloseFlowDeps(get))
  },

  moveToStack: async (id, opts) => {
    await runMoveToStackFlow(id, opts, buildCloseFlowDeps(get))
  },

  repinToDesktop: async (id) => {
    const { receipts, prefs } = get()
    const desktop = receipts.filter((r) => r.status === 'desktop' && r.id !== id)
    const victim = selectDesktopOverflowVictim(desktop, prefs.maxOpenDesktopReceipts)
    if (victim) {
      await stackOverflowVictim(victim.id)
    }
    const updated = await receiptsApi.update(id, { status: 'desktop', archivedAt: null })
    await get().refresh()
    if (updated) await openNativeCard(updated, get().prefs).catch(() => {})
    await syncStackVisibility(get().prefs).catch(() => {})
    if (victim && get().prefs.showDesktopStack) await receiptsApi.notifyStackCatch(victim.id).catch(() => {})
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
    await syncStackVisibility(get().prefs).catch(() => {})
  },

  gatherDesktopToStack: async () => {
    const desktop = get().receipts.filter((r) => r.status === 'desktop')
    if (desktop.length === 0) return
    if (isTauri) {
      await Promise.all(desktop.map((r) => receiptsApi.animateCardToStack(r.id).catch(() => {})))
      await waitMs(300)
    }
    for (const r of desktop) {
      await receiptsApi.update(r.id, { status: 'stacked', alwaysOnTop: false })
    }
    await get().refresh()
    await syncStackVisibility(get().prefs).catch(() => {})
    if (get().prefs.showDesktopStack) {
      await receiptsApi.notifyStackCatch(desktop[desktop.length - 1].id).catch(() => {})
    }
    if (isTauri) {
      await Promise.all(desktop.map((r) => receiptsApi.closeCardWindow(r.id).catch(() => {})))
    }
  },

  deleteReceipt: async (id) => {
    await runDeleteReceiptFlow(id, buildCloseFlowDeps(get))
  },

  commitFreeformToCalendar: async (id) => {
    const res = await receiptsApi.commitFreeformToCalendar(id)
    await get().refresh()
    return res.createdCount
  },
}))
