import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import type { Company, Task, CreateTaskPayload, Project, ProjectPatch, WorkspaceScope } from '@shared/types'
import type { TaskExportOptions, TaskExportSnapshot } from './task-export-model.ts'
import type { useTaskStore as TaskStoreType } from '../store/useTaskStore'
import type { useProjectStore as ProjectStoreType } from '../store/useProjectStore'

const DATE = '2026-10-08'
const all: WorkspaceScope = { type: 'all' }
const projectScope = (projectId: number): WorkspaceScope => ({ type: 'project', projectId })
const companyScope = (companyId: number): WorkspaceScope => ({ type: 'company', companyId })
const companies: Company[] = [
  { id: 1, name: '默认公司', createdAt: '' },
  { id: 2, name: '业务公司', createdAt: '' },
  { id: 3, name: '空公司', createdAt: '' },
]
const projects: Project[] = [
  { id: 1, companyId: 1, name: '默认项目', createdAt: '' },
  { id: 2, companyId: 2, name: '工作', createdAt: '' },
  { id: 3, companyId: 2, name: '学习', createdAt: '' },
]

function task(id: number, projectId: number): Task {
  return { id, projectId, title: `任务 ${id}`, priority: 'none', dueDate: DATE, isCompleted: false, isFailed: false, completedAt: null, notes: null, recurrenceType: null, recurrenceEnd: null, createdAt: '', updatedAt: '' }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

let savedScope: WorkspaceScope = projectScope(1)
let savedCompanies = companies
let savedProjects = projects
let widgetNotifyCount = 0
let lastExportOptions: TaskExportOptions | null = null
const snapshot: TaskExportSnapshot = {
  capturedAt: '2026-10-08T09:30:00.000Z',
  today: DATE,
  includeRecurring: false,
  scope: { type: 'all' },
  tasks: [],
  summary: { taskCount: 0, subtaskCount: 0, completedSubtaskCount: 0 },
}

const api = {
  tasksApi: {
    list: async (_start: string, _end: string, _scope: WorkspaceScope): Promise<Task[]> => [],
    create: async (payload: CreateTaskPayload): Promise<Task> => task(1, payload.projectId ?? 1),
    update: async (_id: number, _patch: unknown): Promise<Task> => task(1, 1),
    detachOccurrence: async (_id: number, _date: string, _patch: unknown): Promise<Task> => task(9, 2),
    exportSnapshot: async (options: TaskExportOptions): Promise<TaskExportSnapshot> => {
      lastExportOptions = options
      return snapshot
    },
  },
  projectsApi: {
    listCompanies: async () => savedCompanies,
    list: async () => savedProjects,
    getSelection: async (): Promise<WorkspaceScope> => ({ ...savedScope }),
    select: async (scope: WorkspaceScope) => { savedScope = scope },
    createCompany: async (name: string) => {
      const company = { id: 4, name, createdAt: '' }
      savedCompanies = [...savedCompanies, company]
      return company
    },
    renameCompany: async (id: number, name: string) => {
      const updated = { ...savedCompanies.find((item) => item.id === id)!, name }
      savedCompanies = savedCompanies.map((item) => item.id === id ? updated : item)
      return updated
    },
    create: async (name: string, companyId: number) => {
      const project = { id: 4, companyId, name, createdAt: '' }
      savedProjects = [...savedProjects, project]
      return project
    },
    update: async (id: number, patch: ProjectPatch) => {
      const updated = { ...savedProjects.find((item) => item.id === id)!, ...patch }
      savedProjects = savedProjects.map((item) => item.id === id ? updated : item)
      return updated
    },
  },
}
const listTasks = api.tasksApi.list
const createTask = api.tasksApi.create
const detachOccurrence = api.tasksApi.detachOccurrence
const getSelection = api.projectsApi.getSelection
const listProjects = api.projectsApi.list
const listeners = new Map<string, () => void>()

Object.defineProperty(globalThis, '__calendarProjectApi', { value: api, configurable: true })
Object.defineProperty(globalThis, 'window', {
  value: { electronAPI: {
    invoke: async () => { widgetNotifyCount += 1 },
    on: (channel: string, listener: () => void) => { listeners.set(channel, listener); return () => listeners.delete(channel) },
  } },
  configurable: true,
})

const bundle = await build({
  stdin: { contents: "export { useTaskStore } from './src/store/useTaskStore'; export { useProjectStore } from './src/store/useProjectStore';", resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'ts' },
  tsconfig: fileURLToPath(new URL('../../tsconfig.app.json', import.meta.url)),
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: '可控异步 API', setup(builder) {
    builder.onResolve({ filter: /^@\/api$/ }, () => ({ path: 'api', namespace: '项目状态测试' }))
    builder.onLoad({ filter: /.*/, namespace: '项目状态测试' }, () => ({ contents: 'export const tasksApi = globalThis.__calendarProjectApi.tasksApi; export const projectsApi = globalThis.__calendarProjectApi.projectsApi;', loader: 'js' }))
  } }],
})
const { useTaskStore, useProjectStore } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`) as {
  useTaskStore: typeof TaskStoreType
  useProjectStore: typeof ProjectStoreType
}
const workspace = useProjectStore.getState
const taskStore = useTaskStore.getState
const fetchTasks = () => taskStore().fetchTasks(DATE, DATE)

async function receiveProjectsChanged() {
  listeners.get('push:projectsChanged')!()
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test.beforeEach(() => {
  savedScope = projectScope(1)
  savedCompanies = companies
  savedProjects = projects
  api.projectsApi.list = listProjects
  api.projectsApi.getSelection = getSelection
  api.tasksApi.list = listTasks
  api.tasksApi.create = createTask
  api.tasksApi.detachOccurrence = detachOccurrence
  widgetNotifyCount = 0
  lastExportOptions = null
  useProjectStore.setState({ companies, projects, selectedScope: savedScope, error: null })
  useTaskStore.setState({ tasks: [], loading: false })
})

test('快速切换项目、公司和全部时立即清空旧任务，较晚返回的数据不会覆盖新列表', async () => {
  const oldProject = deferred<Task[]>()
  const oldCompany = deferred<Task[]>()
  const latest = [task(11, 1), task(12, 2)]
  api.tasksApi.list = async (_start, _end, scope) => {
    if (scope.type === 'project') return oldProject.promise
    if (scope.type === 'company') return oldCompany.promise
    return latest
  }
  useTaskStore.setState({ tasks: [task(1, 1)] })
  const first = fetchTasks()
  await workspace().selectScope(companyScope(2))
  assert.deepEqual(taskStore().tasks, [])
  const second = fetchTasks()
  await workspace().selectScope(all)
  await fetchTasks()
  oldCompany.resolve([task(2, 2)])
  oldProject.resolve([task(1, 1)])
  await Promise.all([first, second])
  assert.equal(taskStore().tasks, latest)
  assert.equal(taskStore().loading, false)
})

test('另一窗口返回等值公司范围时保留选择对象和正在读取的任务', async () => {
  savedScope = companyScope(2)
  await workspace().initialize()
  const currentSelection = workspace().selectedScope
  const existing = [task(2, 2)]
  useTaskStore.setState({ tasks: existing })
  const pending = deferred<Task[]>()
  api.tasksApi.list = () => pending.promise
  const fetch = fetchTasks()
  await receiveProjectsChanged()
  assert.equal(workspace().selectedScope, currentSelection)
  assert.equal(taskStore().tasks, existing)
  assert.equal(taskStore().loading, true)
  const latest = [task(6, 3)]
  pending.resolve(latest)
  await fetch
  assert.equal(taskStore().tasks, latest)
})

test('新建公司和项目自动切换范围，公司及项目重命名保留当前任务', async () => {
  const company = await workspace().createCompany('新公司')
  assert.deepEqual(savedScope, companyScope(company.id))
  assert.deepEqual(workspace().selectedScope, savedScope)
  const created = await workspace().createProject('新项目', company.id)
  assert.equal(created.companyId, company.id)
  assert.deepEqual(savedScope, projectScope(created.id))
  await workspace().selectScope(companyScope(company.id))
  const existing = [task(8, created.id)]
  useTaskStore.setState({ tasks: existing })
  assert.equal((await workspace().renameCompany(company.id, '最新公司')).name, '最新公司')
  assert.equal((await workspace().updateProject(created.id, { name: '最新项目' })).name, '最新项目')
  assert.equal(workspace().companies.find((item) => item.id === company.id)!.name, '最新公司')
  assert.equal(workspace().projects.find((item) => item.id === created.id)!.name, '最新项目')
  assert.equal(taskStore().tasks, existing)
})

test('项目移出或移入当前公司时立即剔除旧归属，作废旧请求并可重载公司列表', async () => {
  await workspace().selectScope(companyScope(2))
  const inCompany = [task(2, 2), task(3, 3)]
  useTaskStore.setState({ tasks: inCompany })
  const pending = deferred<Task[]>()
  api.tasksApi.list = () => pending.promise
  const oldFetch = fetchTasks()
  await workspace().updateProject(2, { companyId: 1 })
  assert.deepEqual(taskStore().tasks, [inCompany[1]])
  pending.resolve(inCompany)
  await oldFetch
  assert.deepEqual(taskStore().tasks, [inCompany[1]])
  assert.equal(taskStore().loading, false)

  savedProjects = savedProjects.map((project) => project.id === 1 ? { ...project, companyId: 2 } : project)
  await receiveProjectsChanged()
  assert.deepEqual(workspace().selectedScope, companyScope(2))
  assert.equal(workspace().projects[0].companyId, 2)
  api.tasksApi.list = async () => [task(1, 1), inCompany[1]]
  await fetchTasks()
  assert.deepEqual(taskStore().tasks.map((item) => item.projectId), [1, 3])
})

test('跨窗口通知同步新公司、新项目及范围变化，清空旧范围任务', async () => {
  await workspace().initialize()
  useTaskStore.setState({ tasks: [task(6, 1)] })
  const company = await api.projectsApi.createCompany('另一窗口的公司')
  const project = await api.projectsApi.create('另一窗口的项目', company.id)
  savedScope = companyScope(company.id)
  await receiveProjectsChanged()
  assert.deepEqual(workspace().companies.at(-1), company)
  assert.deepEqual(workspace().projects.at(-1), project)
  assert.deepEqual(workspace().selectedScope, savedScope)
  assert.deepEqual(taskStore().tasks, [])

  const existing = [task(9, project.id)]
  useTaskStore.setState({ tasks: existing })
  await api.projectsApi.renameCompany(company.id, '跨窗口公司改名')
  await api.projectsApi.update(project.id, { name: '跨窗口项目改名' })
  await receiveProjectsChanged()
  assert.equal(workspace().companies.at(-1)!.name, '跨窗口公司改名')
  assert.equal(workspace().projects.at(-1)!.name, '跨窗口项目改名')
  assert.equal(taskStore().tasks, existing)
})

test('保存新范围前发出的旧设置请求不会覆盖新选择', async () => {
  const response = deferred<WorkspaceScope>()
  api.projectsApi.getSelection = () => response.promise
  const oldRefresh = workspace().refresh()
  await workspace().selectScope(projectScope(2))
  response.resolve(all)
  await oldRefresh
  assert.deepEqual(workspace().selectedScope, projectScope(2))
  assert.deepEqual(savedScope, projectScope(2))
})

test('跨窗口刷新在范围保存期间到达时，保存结束后重新读取持久化选择', async () => {
  await workspace().initialize()
  const write = deferred<void>()
  const originalSelect = api.projectsApi.select
  api.projectsApi.select = () => write.promise
  try {
    const localSelect = workspace().selectScope(projectScope(2))
    savedScope = companyScope(2)
    await receiveProjectsChanged()
    assert.deepEqual(workspace().selectedScope, projectScope(1))
    write.resolve()
    await localSelect
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.deepEqual(workspace().selectedScope, companyScope(2))
  } finally { api.projectsApi.select = originalSelect }
})

test('改名前发出的旧列表不能恢复旧名称，同时仍可同步其他公司的变化', async () => {
  const pending = deferred<Project[]>()
  api.projectsApi.list = () => pending.promise
  const refresh = workspace().refresh()
  await workspace().updateProject(2, { name: '最新名称' })
  await api.projectsApi.update(3, { companyId: 1 })
  api.projectsApi.list = listProjects
  pending.resolve(projects)
  await refresh
  assert.equal(workspace().projects[1].name, '最新名称')
  assert.equal(workspace().projects[2].companyId, 1)
})

test('迟到的本地改名响应不能覆盖跨窗口已同步的新公司归属', async () => {
  await workspace().initialize()
  await workspace().selectScope(companyScope(2))
  useTaskStore.setState({ tasks: [task(2, 2), task(3, 3)] })
  const saved = deferred<Project>()
  const originalUpdate = api.projectsApi.update
  api.projectsApi.update = () => saved.promise
  try {
    const localRename = workspace().updateProject(2, { name: '本地改名' })
    const renamed = await originalUpdate(2, { name: '本地改名' })
    await originalUpdate(2, { companyId: 1 })
    await receiveProjectsChanged()
    assert.equal(workspace().projects[1].companyId, 1)
    saved.resolve(renamed)
    await localRename
    assert.equal(workspace().projects[1].companyId, 1)
    assert.deepEqual(taskStore().tasks.map((item) => item.projectId), [3])
  } finally { api.projectsApi.update = originalUpdate }
})

test('新任务按三级范围预选归属，空公司回退默认项目或首个可用项目', async () => {
  const observed: Array<number | undefined> = []
  api.tasksApi.create = async (payload) => {
    observed.push(payload.projectId)
    return task(observed.length, payload.projectId!)
  }
  for (const scope of [companyScope(2), companyScope(3), all, projectScope(3)]) {
    await workspace().selectScope(scope)
    await taskStore().createTask({ title: '任务', dueDate: DATE })
  }
  useProjectStore.setState({ projects: projects.slice(1), selectedScope: all })
  await taskStore().createTask({ title: '任务', dueDate: DATE })
  assert.deepEqual(observed, [2, 1, 1, 3, 2])
})

test('待办新建期间切换公司，保留最初归属并避免将任务插入新列表', async () => {
  const pending = deferred<Task>()
  let capturedProjectId: number | undefined
  api.tasksApi.create = (payload) => { capturedProjectId = payload.projectId; return pending.promise }
  const create = taskStore().createTask({ title: '任务', dueDate: DATE })
  await workspace().selectScope(companyScope(2))
  pending.resolve(task(3, 1))
  await create
  assert.equal(capturedProjectId, 1)
  assert.deepEqual(taskStore().tasks, [])
})

test('待办移动到其他公司后从原公司列表移除', async () => {
  await workspace().selectScope(companyScope(2))
  useTaskStore.setState({ tasks: [task(4, 2)] })
  api.tasksApi.update = async () => task(4, 1)
  await taskStore().updateTask(4, { projectId: 1 })
  assert.deepEqual(taskStore().tasks, [])
})

test('公司项目成员变更刷新后，新建待办响应更新已有条目且保留顺序', async () => {
  await workspace().selectScope(companyScope(2))
  const pending = deferred<Task>()
  api.tasksApi.create = () => pending.promise
  const creation = taskStore().createTask({ title: '刚创建', dueDate: DATE })
  await workspace().updateProject(1, { companyId: 2 })
  api.tasksApi.list = async () => [task(8, 2), task(1, 1)]
  await fetchTasks()
  pending.resolve({ ...task(8, 2), title: '刚创建' })
  await creation
  assert.deepEqual(taskStore().tasks.map((item) => item.id), [8, 1])
  assert.equal(taskStore().tasks[0].title, '刚创建')
})

test('循环任务单日拆分期间刷新列表，新任务只显示一次', async () => {
  await workspace().selectScope(companyScope(2))
  const pending = deferred<Task>()
  api.tasksApi.detachOccurrence = () => pending.promise
  const detaching = taskStore().detachOccurrence(2, DATE, { title: '单日拆分' })
  api.tasksApi.list = async () => [task(9, 2)]
  await fetchTasks()
  pending.resolve(task(9, 2))
  await detaching
  assert.deepEqual(taskStore().tasks.map((item) => item.id), [9])
})

test('导出快照原样传递范围且不写任务、选择或数据变更通知', async () => {
  await workspace().selectScope(projectScope(2))
  const existing = [task(7, 2)]
  const scope = workspace().selectedScope
  useTaskStore.setState({ tasks: existing })
  for (const includeRecurring of [true, false]) {
    const options = { includeRecurring, scope: companyScope(2) }
    assert.equal(await taskStore().fetchExportSnapshot(options), snapshot)
    assert.equal(lastExportOptions, options)
    assert.equal(taskStore().tasks, existing)
    assert.equal(workspace().selectedScope, scope)
    assert.equal(widgetNotifyCount, 0)
  }
})

test.after(() => {
  Reflect.deleteProperty(globalThis, '__calendarProjectApi')
  Reflect.deleteProperty(globalThis, 'window')
})
