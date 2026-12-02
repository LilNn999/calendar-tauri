import { useEffect, useId, useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Building2, Check, ChevronDown, ChevronRight, LayoutGrid, Pencil, Plus } from 'lucide-react'
import { useToast } from '@/components/ui/toast'
import { ALL_WORKSPACE_SCOPE, DEFAULT_COMPANY_ID, DEFAULT_COMPANY_NAME, DEFAULT_PROJECT_NAME, isSameScope, scopeKey } from '@/lib/projects'
import { cn } from '@/lib/utils'
import { useProjectStore } from '@/store/useProjectStore'
import type { WorkspaceScope } from '@shared/types'
import { WorkspaceManageDialog, type WorkspaceEditor } from './WorkspaceManageDialog'

const PROJECT_DOT_CLASSES = ['bg-primary', 'bg-warning', 'bg-task-low-fg', 'bg-success']
const ROW_FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
const SELECTED_ROW = 'bg-primary/10 text-primary font-semibold'
const SCOPE_ROW = `flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-lg px-3 text-left text-xs hover:bg-accent/50 ${ROW_FOCUS}`
const ACTION_ROW = `flex min-h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-3 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 ${ROW_FOCUS}`
const ICON_BUTTON = `flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground ${ROW_FOCUS}`

function ProjectDot({ id }: { id: number }) {
  return <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', PROJECT_DOT_CLASSES[(id - 1) % PROJECT_DOT_CLASSES.length])} />
}

export function ProjectSwitcher({ compact = false }: { compact?: boolean }) {
  const { companies, projects, selectedScope, selectScope, switching, error } = useProjectStore()
  const { addToast } = useToast()
  const treeId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const openingEditor = useRef(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [editor, setEditor] = useState<WorkspaceEditor | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set())

  const selectedProject = selectedScope.type === 'project'
    ? projects.find((project) => project.id === selectedScope.projectId) : undefined
  const projectCompanyId = selectedProject?.companyId
  const selectedCompanyId = selectedScope.type === 'company' ? selectedScope.companyId : projectCompanyId
  const selectedCompany = companies.find((company) => company.id === selectedCompanyId)
  const newProjectCompany = selectedCompany ?? companies.find((company) => company.id === DEFAULT_COMPANY_ID) ?? companies[0]
  const currentKey = scopeKey(selectedScope)
  const allSelected = selectedScope.type === 'all'
  const companyName = selectedCompany?.name ?? DEFAULT_COMPANY_NAME
  const projectName = selectedProject?.name ?? DEFAULT_PROJECT_NAME
  const fullLabel = allSelected ? '全部项目' : selectedScope.type === 'company'
    ? `${companyName}（全部）` : `${companyName} / ${projectName}`
  const triggerLabel = !compact || allSelected ? fullLabel : selectedScope.type === 'company'
    ? `${companyName} · 全部项目` : `${projectName}（${companyName}）`

  useEffect(() => { setMenuOpen(false) }, [currentKey])

  useEffect(() => {
    if (projectCompanyId === undefined) return
    setCollapsed((previous) => {
      if (!previous.has(projectCompanyId)) return previous
      const next = new Set(previous)
      next.delete(projectCompanyId)
      return next
    })
  }, [currentKey, projectCompanyId])

  const toggleCompany = (id: number) => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const chooseScope = (next: WorkspaceScope) => {
    setMenuOpen(false)
    void selectScope(next).catch((cause: unknown) => {
      addToast({ title: cause instanceof Error ? cause.message : '切换工作区失败，请重试', variant: 'destructive' })
    })
  }

  const openEditor = (value: WorkspaceEditor) => {
    openingEditor.current = true
    setMenuOpen(false)
    setEditor(value)
  }

  return (
    <>
      <Popover.Root open={menuOpen} onOpenChange={(open) => { if (!open || !switching) setMenuOpen(open) }}>
        <Popover.Trigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-label={`切换公司或项目，当前范围：${fullLabel}`}
            aria-disabled={switching}
            title={fullLabel}
            onMouseDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            className={cn(
              'inline-flex min-w-0 items-center gap-2 rounded-lg px-2 font-medium text-foreground hover:bg-current/10 data-[state=open]:bg-current/15 outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50',
              compact ? 'h-7 w-full text-[11px]' : 'h-8 max-w-52 text-xs',
            )}
          >
            {allSelected ? <LayoutGrid className="size-3.5 shrink-0" aria-hidden="true" />
              : selectedScope.type === 'company' ? <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
              : <ProjectDot id={selectedScope.projectId} />}
            <span className="min-w-0 truncate">{triggerLabel}</span>
            <ChevronDown aria-hidden="true" className={cn('size-3 shrink-0 opacity-60', compact && 'ml-auto')} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            collisionPadding={8}
            aria-label="切换公司 / 项目"
            className="z-[100] flex w-80 max-w-[calc(100vw-1rem)] max-h-[var(--radix-popover-content-available-height)] flex-col rounded-xl border border-border-subtle bg-surface-raised p-1.5 text-popover-foreground shadow-float outline-none"
            onMouseDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onCloseAutoFocus={(event) => { if (openingEditor.current) event.preventDefault() }}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 px-2 pt-2 pb-2.5 text-[11px] text-muted-foreground">
              <span className="font-semibold text-foreground">切换公司 / 项目</span>
              <span>{companies.length} 家公司 · {projects.length} 个项目</span>
            </div>
            <button type="button" aria-pressed={allSelected} className={cn(SCOPE_ROW, 'shrink-0', allSelected && SELECTED_ROW)} onClick={() => chooseScope(ALL_WORKSPACE_SCOPE)}>
              <LayoutGrid className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">全部项目</span>
              {allSelected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
            </button>
            <div aria-hidden="true" className="mx-1 my-1.5 h-px shrink-0 bg-border-subtle" />

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
              {companies.map((company) => {
                const children = projects.filter((project) => project.companyId === company.id)
                const companyScope: WorkspaceScope = { type: 'company', companyId: company.id }
                const selected = isSameScope(selectedScope, companyScope)
                const expanded = !collapsed.has(company.id)
                const groupId = `${treeId}-company-${company.id}`
                const Chevron = expanded ? ChevronDown : ChevronRight

                return (
                  <div key={company.id}>
                    <div className={cn('group flex min-w-0 items-center gap-0.5 rounded-lg px-1 hover:bg-accent/50', selected && SELECTED_ROW)}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={groupId}
                        aria-label={`${expanded ? '折叠' : '展开'} ${company.name}`}
                        title={`${expanded ? '折叠' : '展开'} ${company.name}`}
                        className={ICON_BUTTON}
                        onClick={() => toggleCompany(company.id)}
                      >
                        <Chevron className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-pressed={selected}
                        title={`${company.name}（全部项目）`}
                        className={`flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 text-left text-xs ${ROW_FOCUS}`}
                        onClick={() => chooseScope(companyScope)}
                      >
                        <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{company.name}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">{children.length} 个项目</span>
                        {selected && <Check className="ml-auto size-3.5 shrink-0" aria-hidden="true" />}
                      </button>
                      <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <button type="button" title="新建项目" aria-label={`在 ${company.name} 下新建项目`} className={ICON_BUTTON} onClick={() => openEditor({ type: 'create-project', companyId: company.id })}>
                          <Plus className="size-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" title="重命名公司" aria-label={`重命名 ${company.name}`} className={ICON_BUTTON} onClick={() => openEditor({ type: 'rename-company', company })}>
                          <Pencil className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <div id={groupId} hidden={!expanded} className="my-0.5 ml-4 space-y-0.5 border-l border-border-subtle pl-2">
                      {children.map((project) => {
                        const projectScope: WorkspaceScope = { type: 'project', projectId: project.id }
                        const active = isSameScope(selectedScope, projectScope)
                        return (
                          <button
                            key={project.id}
                            type="button"
                            title={`${company.name} / ${project.name}`}
                            aria-pressed={active}
                            className={cn(SCOPE_ROW, 'min-h-8', active && SELECTED_ROW)}
                            onClick={() => chooseScope(projectScope)}
                          >
                            <ProjectDot id={project.id} />
                            <span className="flex-1 truncate">{project.name}</span>
                            {active && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
                          </button>
                        )
                      })}
                      {children.length === 0 && (
                        <div className="flex min-h-8 items-center justify-between gap-2 px-3 text-[11px] text-muted-foreground">
                          <span>暂无项目</span>
                          <button type="button" className={`rounded px-1.5 py-1 text-primary hover:bg-accent ${ROW_FOCUS}`} onClick={() => openEditor({ type: 'create-project', companyId: company.id })}>新建</button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            <div aria-hidden="true" className="mx-1 my-1.5 h-px shrink-0 bg-border-subtle" />
            <div className="shrink-0 space-y-0.5">
              <button type="button" className={ACTION_ROW} onClick={() => openEditor({ type: 'create-company' })}>
                <Plus className="size-3.5 shrink-0" aria-hidden="true" />新建公司
              </button>
              <button type="button" className={ACTION_ROW} disabled={!newProjectCompany}
                onClick={() => { if (newProjectCompany) openEditor({ type: 'create-project', companyId: newProjectCompany.id }) }}>
                <Plus className="size-3.5 shrink-0" aria-hidden="true" />新建项目
              </button>
              {selectedScope.type === 'company' && selectedCompany && (
                <button type="button" className={ACTION_ROW} title={selectedCompany.name} onClick={() => openEditor({ type: 'rename-company', company: selectedCompany })}>
                  <Pencil className="size-3.5 shrink-0" aria-hidden="true" /><span className="shrink-0">重命名当前公司</span>
                  <span className="ml-auto truncate text-[11px]">{selectedCompany.name}</span>
                </button>
              )}
              {selectedProject && (
                <button type="button" className={ACTION_ROW} title={selectedProject.name} onClick={() => openEditor({ type: 'edit-project', project: selectedProject })}>
                  <Pencil className="size-3.5 shrink-0" aria-hidden="true" /><span className="shrink-0">编辑当前项目</span>
                  <span className="ml-auto truncate text-[11px]">{selectedProject.name}</span>
                </button>
              )}
              {error && <p role="alert" className="px-3 py-1 text-[11px] text-destructive">{error}</p>}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {editor && (
        <WorkspaceManageDialog
          editor={editor}
          onClose={() => setEditor(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            openingEditor.current = false
            triggerRef.current?.focus()
          }}
        />
      )}
    </>
  )
}
