import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '@/store/useProjectStore'
import { getDefaultTaskProjectId, scopeKey } from '@/lib/projects'

export function defaultTaskProjectId(): number {
  const { selectedScope, projects } = useProjectStore.getState()
  return getDefaultTaskProjectId(selectedScope, projects)
}

export function useNewTaskProject() {
  const activeKey = useProjectStore((state) => scopeKey(state.selectedScope))
  const suggested = useProjectStore((state) => getDefaultTaskProjectId(state.selectedScope, state.projects))
  const previous = useRef({ key: activeKey, projectId: suggested })
  const [projectId, setProjectId] = useState(suggested)
  useEffect(() => {
    const last = previous.current
    previous.current = { key: activeKey, projectId: suggested }
    setProjectId((current) => last.key !== activeKey || current === last.projectId ? suggested : current)
  }, [activeKey, suggested])
  return [projectId, setProjectId] as const
}

export function TaskProjectField({ value, onChange }: { value: number; onChange: (projectId: number) => void }) {
  const companies = useProjectStore((state) => state.companies)
  const projects = useProjectStore((state) => state.projects)
  return (
    <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      所属项目
      <select
        aria-label="任务所属项目"
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="control-inset h-9 w-full rounded-xl px-3 bg-background text-foreground text-sm outline-none focus:ring-2 focus:ring-ring"
      >
        {companies.map((company) => {
          const children = projects.filter((project) => project.companyId === company.id)
          return children.length > 0 && (
            <optgroup key={company.id} label={company.name}>
              {children.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </optgroup>
          )
        })}
      </select>
    </label>
  )
}

/** 聚合视图中的任务来源。 */
export function TaskProjectBadge({ projectId, compact = false }: { projectId: number; compact?: boolean }) {
  const scopeType = useProjectStore((state) => state.selectedScope.type)
  const project = useProjectStore((state) => state.projects.find((item) => item.id === projectId))
  const companyName = useProjectStore((state) => state.companies.find((item) => item.id === project?.companyId)?.name)
  if (scopeType === 'project') return null
  const projectName = project?.name ?? `项目 #${projectId}`
  const fullName = `${companyName ?? '未归属公司'} / ${projectName}`
  return (
    <span title={fullName} className={`shrink-0 truncate rounded-md bg-secondary px-1.5 py-0.5 leading-tight text-muted-foreground ${compact ? 'max-w-10 text-[9px]' : 'max-w-36 text-[10px]'}`}>
      {scopeType === 'all' && !compact ? fullName : projectName}
    </span>
  )
}
