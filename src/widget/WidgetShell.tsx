import { useState, useEffect, useCallback, useRef } from 'react'
import { Pin, PinOff, Minus, GripHorizontal, ExternalLink, SlidersHorizontal, Plus, X, Printer } from 'lucide-react'
import { Slider } from '@/components/ui/slider'
import { DateTimeInput } from '@/components/DateTimeInput'
import { systemApi } from '@/api'
import { WidgetTaskList } from './WidgetTaskList'
import { WidgetCheckinRow } from './WidgetCheckinRow'
import { toDateString, checkinActiveOn } from '@/lib/utils'
import { resolveDraftDate, watchLocalDay } from '@/lib/local-day'
import { isTauri } from '@/lib/db'
import { tasksApi, checkinsApi, receiptsApi } from '@/api'
import { IPC } from '@shared/ipc-channels'
import { PRIORITY_CONFIG } from '@shared/constants'
import { fireSmallConfetti } from '@/lib/confetti'
import { TASK_FEEDBACK_MS } from '@/lib/use-completion-feedback'
import { SubtaskInputList, type SubtaskInputItem } from '@/components/tasks/SubtaskInputList'
import type { Task, CheckinDefinition, CheckinEntry, Priority } from '@shared/types'
import { ProjectSwitcher } from '@/components/projects/ProjectSwitcher'
import { TaskProjectField, useNewTaskProject, defaultTaskProjectId } from '@/components/projects/TaskProjectField'
import { selectScopeMembership, useProjectStore } from '@/store/useProjectStore'
import { isSameScope, projectIdsInScope } from '@/lib/projects'
import { useToast } from '@/components/ui/toast'

type ResizeDirection = 'East' | 'North' | 'NorthEast' | 'NorthWest' | 'South' | 'SouthEast' | 'SouthWest' | 'West'

interface WidgetDayData {
  date: string
  tasks: Task[]
  definitions: CheckinDefinition[]
  entries: CheckinEntry[]
}

// 悬浮窗边缘/角部缩放手柄（配合 Rust 侧 resizable(true)）
const RESIZE_HANDLES: Array<{ dir: ResizeDirection; className: string }> = [
  { dir: 'North', className: 'top-0 left-2 right-2 h-1.5 cursor-n-resize' },
  { dir: 'South', className: 'bottom-0 left-2 right-2 h-1.5 cursor-s-resize' },
  { dir: 'West', className: 'left-0 top-2 bottom-2 w-1.5 cursor-w-resize' },
  { dir: 'East', className: 'right-0 top-2 bottom-2 w-1.5 cursor-e-resize' },
  { dir: 'NorthWest', className: 'top-0 left-0 h-3.5 w-3.5 cursor-nwse-resize' },
  { dir: 'NorthEast', className: 'top-0 right-0 h-3.5 w-3.5 cursor-nesw-resize' },
  { dir: 'SouthWest', className: 'bottom-0 left-0 h-3.5 w-3.5 cursor-nesw-resize' },
  { dir: 'SouthEast', className: 'bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize' },
]

function startWindowResize(dir: ResizeDirection) {
  if (!isTauri) return
  import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().startResizeDragging(dir))
    .catch(() => {})
}

function formatWidgetDate(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
}

function isActiveToday(def: CheckinDefinition, today: string): boolean {
  return checkinActiveOn(def, today)
}

export function WidgetShell() {
  const selectedScope = useProjectStore((state) => state.selectedScope)
  const projects = useProjectStore((state) => state.projects)
  const scopeMembership = useProjectStore(selectScopeMembership)
  const [projectId, setProjectId] = useNewTaskProject()
  const { addToast } = useToast()
  const activeLoad = useRef<{ date: string } | null>(null)
  const [today, setToday] = useState(() => toDateString(new Date()))
  const todayRef = useRef(today)
  const [dayData, setDayData] = useState<WidgetDayData | null>(null)
  const currentData = dayData?.date === today ? dayData : null
  const loadedTasks = currentData?.tasks ?? []
  const projectIds = projectIdsInScope(selectedScope, projects)
  const tasks = projectIds ? loadedTasks.filter((task) => projectIds.has(task.projectId)) : loadedTasks
  const [alwaysOnTop, setAlwaysOnTop] = useState(true)
  const [opacity, setOpacity] = useState(95)
  const [showOpacitySlider, setShowOpacitySlider] = useState(false)
  const [{ open: showAddForm, date: newDate }, setAddForm] = useState({ open: false, date: today })
  const [newTitle, setNewTitle] = useState('')
  const [newPriority, setNewPriority] = useState<Priority>('none')
  const [newSubtasks, setNewSubtasks] = useState<SubtaskInputItem[]>([])
  const [saving, setSaving] = useState(false)
  // 完成反馈宽限期：刚勾选完成的任务先原地停留播放动画，再沉底
  const [justCompleted, setJustCompleted] = useState<Set<string>>(new Set())

  const loadData = useCallback(async function loadCurrentDay(onlyIfIdle = false): Promise<void> {
    const date = toDateString(new Date())
    const previousDay = todayRef.current
    if (date !== previousDay) {
      todayRef.current = date
      setToday(date)
      setDayData(null)
      setJustCompleted(new Set())
      setAddForm((form) => ({
        ...form,
        date: resolveDraftDate(form.open ? form.date : undefined, previousDay, date),
      }))
    }

    if (onlyIfIdle && activeLoad.current?.date === date) return
    const request = { date }
    activeLoad.current = request
    const workspace = useProjectStore.getState()
    const scope = workspace.selectedScope
    const membership = selectScopeMembership(workspace)
    try {
      const [tasks, definitions, entries] = await Promise.all([
        tasksApi.list(date, date, scope),
        checkinsApi.listDefs(),
        checkinsApi.getEntries(date, date),
      ])
      if (activeLoad.current !== request) return
      // 请求期间也可能跨天，丢弃结果并立即读取新一天的数据。
      if (date !== toDateString(new Date())) return loadCurrentDay()
      const current = useProjectStore.getState()
      if (!isSameScope(scope, current.selectedScope) || membership !== selectScopeMembership(current)) return
      setDayData({ date, tasks, definitions, entries })
    } catch {
      if (activeLoad.current !== request) return
      if (date !== toDateString(new Date())) return loadCurrentDay()
      addToast({ title: '读取悬浮窗数据失败，请重试', variant: 'destructive' })
    } finally {
      if (activeLoad.current === request) activeLoad.current = null
    }
  }, [addToast])

  useEffect(() => {
    setDayData((data) => data && { ...data, tasks: [] })
    setJustCompleted(new Set())
    setAddForm({ open: false, date: todayRef.current })
    setNewTitle('')
    setNewSubtasks([])
  }, [selectedScope])

  useEffect(() => {
    void loadData()
    return () => { activeLoad.current = null }
  }, [selectedScope, scopeMembership, loadData])

  useEffect(() => {
    systemApi.getWidgetPrefs().then((prefs) => {
      setAlwaysOnTop(prefs.alwaysOnTop)
      setOpacity(Math.round(prefs.opacity * 100))
      // 启动时按保存的偏好同步置顶状态（按钮状态 + 窗口属性 + Rust 状态）
      if (isTauri) {
        void systemApi.setAlwaysOnTop(prefs.alwaysOnTop)
      }
      // 恢复窗口位置与尺寸（仅启动时一次，直接设置窗口；不经过 saveWidgetPrefs，避免与 onMoved/onResized 保存形成回路）
      if (isTauri) {
        import('@tauri-apps/api/window')
          .then(async ({ getCurrentWindow }) => {
            const { PhysicalPosition, PhysicalSize } = await import('@tauri-apps/api/dpi')
            const win = getCurrentWindow()
            await win.setPosition(new PhysicalPosition(prefs.posX, prefs.posY))
            // Rust 创建窗口后为修复透明背景会短暂重置一次尺寸，因此前端需再次应用用户缩放结果
            await win.setSize(new PhysicalSize(prefs.width, prefs.height))
          })
          .catch(() => {})
      }
    })
  }, [])

  useEffect(() => {
    const refresh = () => { void loadData() }
    const unsubscribe = window.electronAPI.on(IPC.PUSH_WIDGET_DATA_REFRESH, refresh)
    const stopWatching = watchLocalDay({
      getObservedDay: () => todayRef.current,
      onDayChange: refresh,
      onSameDayVisible: () => { void loadData(true) },
    })
    return () => {
      stopWatching()
      unsubscribe()
    }
  }, [loadData])

  // 窗口移动/缩放时持久化偏好（Tauri 环境）
  useEffect(() => {
    if (!isTauri) return
    let unMoved: (() => void) | undefined
    let unResized: (() => void) | undefined
    let cancelled = false
    import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (cancelled) return
      const win = getCurrentWindow()
      unMoved = await win.onMoved(({ payload }) => {
        void systemApi.saveWidgetPrefs({ posX: payload.x, posY: payload.y })
      })
      unResized = await win.onResized(({ payload }) => {
        void systemApi.saveWidgetPrefs({ width: payload.width, height: payload.height })
      })
    })
    return () => {
      cancelled = true
      unMoved?.()
      unResized?.()
    }
  }, [])

  const toggleAlwaysOnTop = async () => {
    const next = !alwaysOnTop
    setAlwaysOnTop(next)
    await systemApi.setAlwaysOnTop(next)
  }

  const handleOpacityChange = async (v: number) => {
    setOpacity(v)
    await systemApi.setOpacity(v / 100)
  }

  const getActionDate = () => {
    const date = toDateString(new Date())
    if (date !== todayRef.current) void loadData()
    return date
  }

  const updateDayTasks = (date: string, update: (tasks: Task[]) => Task[]) => {
    setDayData((data) => data?.date === date ? { ...data, tasks: update(data.tasks) } : data)
  }

  const handleTaskToggle = async (id: number, completed: boolean, dueDate: string, isRecurring?: boolean) => {
    if (dueDate !== getActionDate()) return
    const isFailed = completed ? false : undefined
    try {
      if (isRecurring) {
        await tasksApi.updateOccurrence(id, dueDate, { isCompleted: completed, isFailed })
      } else {
        await tasksApi.update(id, { isCompleted: completed, isFailed })
      }
    } catch {
      addToast({ title: '更新任务状态失败，请重试', variant: 'destructive' })
      return
    }
    if (dueDate !== getActionDate()) return

    const feedbackKey = `${id}-${dueDate}`
    if (completed) {
      // 完成母任务：子任务一并划掉显示完成（仅展示层联动，不改动数据库子任务状态）
      updateDayTasks(dueDate, (prev) =>
        prev.map((t) =>
          t.id === id && t.dueDate === dueDate
            ? {
                ...t,
                isCompleted: true,
                subtasks: t.subtasks?.map((st) => ({ ...st, isCompleted: true })),
              }
            : t
        )
      )
      // 宽限期内原地停留播放完成反馈动画，到期后再沉底
      setJustCompleted((prev) => new Set(prev).add(feedbackKey))
      window.setTimeout(() => {
        setJustCompleted((prev) => {
          if (!prev.has(feedbackKey)) return prev
          const next = new Set(prev)
          next.delete(feedbackKey)
          return next
        })
      }, TASK_FEEDBACK_MS)
      // 当日任务全部完成时撒花庆祝（与主窗口行为一致）
      const allDone = tasks.length > 0 && tasks.every(
        (t) => (t.id === id && t.dueDate === dueDate) || t.isCompleted
      )
      if (allDone) fireSmallConfetti()
    } else {
      // 取消完成：重新拉取数据库，子任务恢复各自真实状态
      setJustCompleted((prev) => {
        const next = new Set(prev)
        next.delete(feedbackKey)
        return next
      })
      await loadData()
    }
  }

  const handleSubtaskToggle = async (subtaskId: number, date: string, completed: boolean) => {
    if (date !== getActionDate()) return
    try {
      await tasksApi.toggleSubtask(subtaskId, date, completed)
    } catch {
      addToast({ title: '更新子任务状态失败，请重试', variant: 'destructive' })
      return
    }
    if (date !== getActionDate()) return
    updateDayTasks(date, (prev) =>
      prev.map((t) =>
        t.dueDate === date
          ? {
              ...t,
              subtasks: t.subtasks?.map((st) =>
                st.id === subtaskId ? { ...st, isCompleted: t.isCompleted || completed } : st
              ),
            }
          : t
      )
    )
  }

  const handleCheckinChange = async (defId: number, value: string) => {
    const date = getActionDate()
    // 旧日期的控件值可能与当天记录不同，先刷新后再接受当天的操作。
    if (date !== today) return
    try {
      const entry = await checkinsApi.upsertEntry({ definitionId: defId, entryDate: date, value })
      if (date !== getActionDate()) return
      setDayData((data) => {
        if (data?.date !== date) return data
        const entries = [...data.entries]
        const index = entries.findIndex((item) => item.definitionId === defId)
        if (index === -1) entries.push(entry)
        else entries[index] = entry
        return { ...data, entries }
      })
    } catch {
      addToast({ title: '保存打卡失败，请重试', variant: 'destructive' })
    }
  }

  const handleCreateTask = async () => {
    const title = newTitle.trim()
    if (!title || saving) return
    const dueDate = resolveDraftDate(newDate, today, getActionDate())
    setSaving(true)
    try {
      await tasksApi.create({
        projectId,
        title,
        priority: newPriority,
        dueDate,
        subtasks: newSubtasks.map((s) => s.title.trim()).filter(Boolean),
      })
      setNewTitle('')
      setNewPriority('none')
      setNewSubtasks([])
      setAddForm({ open: false, date: todayRef.current })
      // 重新拉取本地列表；主窗口由 TASKS_CREATE 的刷新信号同步
      await loadData()
    } catch (error) {
      addToast({ title: error instanceof Error ? error.message : '添加任务失败，请重试', variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const activeDefinitions = currentData?.definitions.filter((d) => isActiveToday(d, today)) ?? []
  const completedCount = tasks.filter((t) => t.isCompleted).length
  const progress = tasks.length > 0 ? (completedCount / tasks.length) * 100 : 0

  const PRIORITY_WEIGHT: Record<string, number> = { high: 3, medium: 2, low: 1, none: 0 }
  const sortedTasks = [...tasks].sort((a, b) => {
    // 完成反馈宽限期内保持原位，动画播完后再沉底
    const aGroup = (a.isCompleted || a.isFailed) && !justCompleted.has(`${a.id}-${a.dueDate}`) ? 1 : 0
    const bGroup = (b.isCompleted || b.isFailed) && !justCompleted.has(`${b.id}-${b.dueDate}`) ? 1 : 0
    if (aGroup !== bGroup) return aGroup - bGroup
    if (aGroup === 0) {
      const pw = (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0)
      if (pw !== 0) return pw
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    }
    return 0
  })

  return (
    <div
      className="widget-shell relative flex flex-col h-full w-full overflow-hidden rounded-2xl border border-border-subtle backdrop-blur-2xl transition-opacity duration-200"
      style={{
        backgroundColor: 'hsl(var(--widget-bg))',
        backgroundImage: 'var(--widget-texture)',
        backgroundSize: 'cover',
        opacity: opacity / 100,
      }}
    >
      {/* 边缘/角部缩放手柄 */}
      {RESIZE_HANDLES.map(({ dir, className }) => (
        <div
          key={dir}
          className={`absolute z-50 touch-none select-none ${className}`}
          onPointerDown={(e) => {
            e.preventDefault()
            startWindowResize(dir)
          }}
        />
      ))}

      {/* 顶部渐变色条 */}
      <div className="h-px rounded-t-xl flex-shrink-0 bg-day-ring/40"
 />

      {/* 标题栏 */}
      <div
        className="widget-toolbar bg-surface-subtle/70 flex items-center justify-between px-3 py-2 flex-shrink-0 border-b border-border-subtle cursor-move select-none"
        data-tauri-drag-region style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="flex-1 min-w-0 flex items-center gap-2">
          <GripHorizontal className="h-3 w-3 text-control-muted-foreground" />
          <div className="flex flex-col leading-tight">
            <span className="text-xs font-semibold text-control-fg">今日</span>
            <span className="text-[10px] text-control-muted-foreground">{formatWidgetDate(today)}</span>
          </div>
        </div>
        <div
          className="flex items-center gap-0.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            onClick={() => void receiptsApi.showPrinter({ mode: 'linked', sourceType: 'today', date: today })}
            className="surface-action h-6 w-6 flex items-center justify-center rounded-full transition-colors"
            title="把今日待办打印成桌面小票"
          >
            <Printer className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setShowOpacitySlider(!showOpacitySlider)}
            aria-expanded={showOpacitySlider}
            className="surface-action h-6 w-6 flex items-center justify-center rounded-full transition-colors"
            title="透明度"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={toggleAlwaysOnTop}
            aria-pressed={alwaysOnTop}
            className="surface-action h-6 w-6 flex items-center justify-center rounded-full transition-colors"
            title={alwaysOnTop ? '取消置顶' : '窗口置顶'}
          >
            {alwaysOnTop
              ? <Pin className="h-3.5 w-3.5" />
              : <PinOff className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={() => systemApi.showMainWindow()}
            className="surface-action h-6 w-6 flex items-center justify-center rounded-full transition-colors"
            title="打开主窗口"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => systemApi.hideWidget()}
            className="surface-action h-6 w-6 flex items-center justify-center rounded-full transition-colors"
            title="隐藏悬浮窗"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="px-3 py-2 border-b border-border-subtle shrink-0"><ProjectSwitcher compact /></div>

      {/* 透明度滑块 */}
      {showOpacitySlider && (
        <div className="px-3 py-2 border-b border-border-subtle bg-surface-subtle/80 flex-shrink-0">
          <div className="flex-1 min-w-0 flex items-center gap-2">
            <span className="text-[10px] text-control-muted-foreground w-8">透明度</span>
            <Slider
              value={opacity}
              onValueChange={handleOpacityChange}
              min={20}
              max={100}
              step={5}
              className="flex-1"
            />
            <span className="text-[10px] text-control-muted-foreground w-7 text-right">{opacity}%</span>
          </div>
        </div>
      )}

      {/* 任务进度条 */}
      {tasks.length > 0 && (
        <div className="px-3 pt-2.5 pb-1 flex-shrink-0">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-medium text-muted-foreground">今日任务</span>
            <span className="text-[10px] text-muted-foreground">{completedCount}/{tasks.length}</span>
          </div>
          <div className="h-1.5 bg-surface-inset shadow-inset rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${progress}%`,
                background: progress === 100
                  ? 'hsl(var(--success))'
                  : undefined,
              }}
            />
          </div>
        </div>
      )}

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto px-3 pb-3 pt-1 flex flex-col gap-3 min-h-0">
        {/* 新增日程按钮 / 内嵌表单 */}
        {showAddForm ? (
          <div className="flex flex-col gap-1.5 card-elevated bg-surface-raised p-2 flex-shrink-0">
            <input
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleCreateTask() }}
              placeholder="任务标题…"
              className="control-inset h-8 w-full rounded-lg px-2 text-xs outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground"
            />
            <div className="flex items-center gap-1.5">
              <DateTimeInput
                type="date"
                label="日程日期"
                compact
                value={newDate}
                onChange={(e) => setAddForm({ open: true, date: e.target.value || getActionDate() })}
                className="w-auto flex-1"
              />
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as Priority)}
                aria-label="日程优先级"
                className="control-inset h-7 w-24 shrink-0 rounded-lg px-1 text-[11px] outline-none focus:ring-1 focus:ring-ring"
              >
                {(Object.keys(PRIORITY_CONFIG) as Priority[]).map((p) => (
                  <option key={p} value={p}>{PRIORITY_CONFIG[p].label}优先级</option>
                ))}
              </select>
            </div>
            <TaskProjectField value={projectId} onChange={setProjectId} />
            <SubtaskInputList value={newSubtasks} onChange={setNewSubtasks} />
            <div className="flex items-center justify-end gap-1.5">
              <button
                onClick={() => setAddForm({ open: false, date: getActionDate() })}
                className="control-raised flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground hover:bg-surface-hover transition-colors"
              >
                <X className="h-3 w-3" /> 取消
              </button>
              <button
                onClick={handleCreateTask}
                disabled={saving || !newTitle.trim()}
                className="flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground shadow-raised hover:brightness-105 disabled:opacity-50 transition-[filter,opacity]"
              >
                <Plus className="h-3 w-3" /> {saving ? '添加中…' : '添加'}
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => {
              setProjectId(defaultTaskProjectId())
              setAddForm({ open: true, date: getActionDate() })
            }}
            className="surface-action flex-shrink-0 flex items-center justify-center gap-1 rounded-full border border-dashed border-border-subtle text-[11px] py-1 transition-colors"
          >
            <Plus className="h-3 w-3" /> 添加日程
          </button>
        )}

        {currentData && (
          <WidgetTaskList key={today} tasks={sortedTasks} onToggle={handleTaskToggle} onSubtaskToggle={handleSubtaskToggle} />
        )}

        {currentData && activeDefinitions.length > 0 && (
          <>
            <div className="h-px bg-border-subtle" />
            <WidgetCheckinRow
              key={today}
              definitions={activeDefinitions}
              entries={currentData.entries}
              onChange={handleCheckinChange}
            />
          </>
        )}
      </div>
    </div>
  )
}
