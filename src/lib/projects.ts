import type { Project, WorkspaceScope } from './types.ts'

export const DEFAULT_COMPANY_ID = 1
export const DEFAULT_COMPANY_NAME = '默认公司'
export const DEFAULT_PROJECT_ID = 1
export const DEFAULT_PROJECT_NAME = '默认项目'
export const PROJECT_SELECTION_KEY = 'selectedProjectId'
export const WORKSPACE_SCOPE_KEY = 'selectedWorkspaceScope'
export const ALL_WORKSPACE_SCOPE: WorkspaceScope = { type: 'all' }
export const DEFAULT_WORKSPACE_SCOPE: WorkspaceScope = { type: 'project', projectId: DEFAULT_PROJECT_ID }
const NAME_MAX_LENGTH = 40

function normalizeName(name: string, label: string): string {
  const normalized = typeof name === 'string' ? name.trim() : ''
  if (!normalized) throw new Error(`请输入${label}名称`)
  if (Array.from(normalized).length > NAME_MAX_LENGTH) throw new Error(`${label}名称最多 ${NAME_MAX_LENGTH} 个字`)
  if (normalized.includes('\0')) throw new Error(`${label}名称包含无效字符`)
  return normalized
}

export function normalizeCompanyName(name: string): string {
  return normalizeName(name, '公司')
}

export function normalizeProjectName(name: string): string {
  return normalizeName(name, '项目')
}

/** SQLite NOCASE 只折叠 ASCII 字母，内存实现使用同样的规则。 */
export function nameKey(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

export function isEntityId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

export function isWorkspaceScope(value: unknown): value is WorkspaceScope {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  if (value.type === 'all') return true
  if (value.type === 'company') return 'companyId' in value && isEntityId(value.companyId)
  return value.type === 'project' && 'projectId' in value && isEntityId(value.projectId)
}

export function requireWorkspaceScope(value: unknown): asserts value is WorkspaceScope {
  if (!isWorkspaceScope(value)) throw new Error('请选择有效的工作区范围')
}

export function scopeKey(scope: WorkspaceScope): string {
  switch (scope.type) {
    case 'all': return 'all'
    case 'company': return `company:${scope.companyId}`
    case 'project': return `project:${scope.projectId}`
  }
}

export function isSameScope(a: WorkspaceScope, b: WorkspaceScope): boolean {
  return scopeKey(a) === scopeKey(b)
}

export function getDefaultTaskProjectId(scope: WorkspaceScope, projects: readonly Project[]): number {
  if (scope.type === 'project') return scope.projectId
  if (scope.type === 'company') {
    const first = projects.find((project) => project.companyId === scope.companyId)
    if (first) return first.id
  }
  return projects.find((project) => project.id === DEFAULT_PROJECT_ID)?.id ?? projects[0]?.id ?? DEFAULT_PROJECT_ID
}

/** 只在公司视图的项目成员变化时更新，重命名不会触发重载。 */
export function scopeMembershipKey(scope: WorkspaceScope, projects: readonly Project[]): string {
  if (scope.type !== 'company') return ''
  return projects.filter((project) => project.companyId === scope.companyId).map((project) => project.id).join(',')
}

export function projectIdsInScope(scope: WorkspaceScope, projects: readonly Project[]): ReadonlySet<number> | null {
  requireWorkspaceScope(scope)
  if (scope.type === 'all') return null
  if (scope.type === 'project') return new Set([scope.projectId])
  return new Set(projects.filter((project) => project.companyId === scope.companyId).map((project) => project.id))
}

export function taskScopeSql(scope: WorkspaceScope): { where: string; params: number[] } {
  requireWorkspaceScope(scope)
  switch (scope.type) {
    case 'all': return { where: '1 = 1', params: [] }
    case 'company': return { where: 'projectId IN (SELECT id FROM projects WHERE companyId = ?)', params: [scope.companyId] }
    case 'project': return { where: 'projectId = ?', params: [scope.projectId] }
  }
}
