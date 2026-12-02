import { create } from 'zustand'
import { projectsApi } from '@/api'
import { DEFAULT_WORKSPACE_SCOPE, isSameScope, scopeMembershipKey } from '@/lib/projects'
import { IPC } from '@shared/ipc-channels'
import type { Company, Project, ProjectPatch, WorkspaceScope } from '@shared/types'

interface ProjectState {
  companies: Company[]
  projects: Project[]
  selectedScope: WorkspaceScope
  switching: boolean
  error: string | null
  initialize: () => Promise<void>
  refresh: () => Promise<void>
  selectScope: (scope: WorkspaceScope) => Promise<void>
  createCompany: (name: string) => Promise<Company>
  renameCompany: (id: number, name: string) => Promise<Company>
  createProject: (name: string, companyId: number) => Promise<Project>
  updateProject: (id: number, patch: ProjectPatch) => Promise<Project>
}

export const selectScopeMembership = (state: ProjectState) => scopeMembershipKey(state.selectedScope, state.projects)

let refreshRequest = 0
let listRevision = 0
let appliedRefreshRevision = 0
let selectionRevision = 0
let refreshAfterSelection = false
let initialized = false

function upsert<T extends { id: number }>(items: T[], saved: T): T[] {
  return [...items.filter((item) => item.id !== saved.id), saved].sort((a, b) => a.id - b.id)
}

async function saveItem<T>(write: () => Promise<T>, apply: (item: T) => void): Promise<T> {
  const observedRefresh = appliedRefreshRevision
  const observedWrite = listRevision
  const saved = await write()
  const listChanged = observedRefresh !== appliedRefreshRevision || observedWrite !== listRevision
  ++listRevision
  if (!listChanged) {
    apply(saved)
  } else {
    // 写入响应期间接收过新的列表，重新读取以免用旧响应覆盖另一窗口的新值。
    await useProjectStore.getState().refresh().catch(() => {})
  }
  return saved
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  companies: [],
  projects: [],
  selectedScope: DEFAULT_WORKSPACE_SCOPE,
  switching: false,
  error: null,

  refresh: async () => {
    const request = ++refreshRequest
    const revision = listRevision
    const selection = selectionRevision
    if (get().switching) refreshAfterSelection = true
    try {
      const [companies, projects, scope] = await Promise.all([
        projectsApi.listCompanies(), projectsApi.list(), projectsApi.getSelection(),
      ])
      if (request !== refreshRequest) return
      if (revision !== listRevision) {
        // 本次读取期间有本地写入，重读两张表以合并其他窗口的变化。
        await get().refresh()
        return
      }
      ++appliedRefreshRevision
      set((state) => ({
        companies,
        projects,
        selectedScope: !state.switching && selection === selectionRevision && !isSameScope(state.selectedScope, scope)
          ? scope : state.selectedScope,
        error: null,
      }))
    } catch (error) {
      if (request === refreshRequest) set({ error: error instanceof Error ? error.message : '读取公司与项目失败，请重试' })
      throw error
    }
  },

  initialize: async () => {
    if (!initialized) {
      window.electronAPI.on(IPC.PUSH_PROJECTS_CHANGED, () => { void get().refresh().catch(() => {}) })
      initialized = true
    }
    await get().refresh()
  },

  selectScope: async (scope) => {
    if (get().switching || isSameScope(get().selectedScope, scope)) return
    ++selectionRevision
    set({ switching: true, error: null })
    try {
      await projectsApi.select(scope)
      set({ selectedScope: scope })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : '切换工作区失败，请重试' })
      throw error
    } finally {
      ++selectionRevision
      set({ switching: false })
      if (refreshAfterSelection) {
        refreshAfterSelection = false
        void get().refresh().catch(() => {})
      }
    }
  },

  createCompany: async (name) => {
    const company = await saveItem(() => projectsApi.createCompany(name), (saved) => {
      set((state) => ({ companies: upsert(state.companies, saved), error: null }))
    })
    await get().selectScope({ type: 'company', companyId: company.id }).catch(() => {})
    return company
  },

  renameCompany: (id, name) => saveItem(() => projectsApi.renameCompany(id, name), (company) => {
    set((state) => ({ companies: upsert(state.companies, company), error: null }))
  }),

  createProject: async (name, companyId) => {
    const project = await saveItem(() => projectsApi.create(name, companyId), (saved) => {
      set((state) => ({ projects: upsert(state.projects, saved), error: null }))
    })
    await get().selectScope({ type: 'project', projectId: project.id }).catch(() => {})
    return project
  },

  updateProject: (id, patch) => saveItem(() => projectsApi.update(id, patch), (project) => {
    set((state) => ({ projects: upsert(state.projects, project), error: null }))
  }),
}))
