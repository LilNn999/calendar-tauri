/** 公司，对应 SQLite companies 表。 */
export interface Company {
  id: number
  name: string
  createdAt: string
}

/** 待办项目，对应 SQLite projects 表。 */
export interface Project {
  id: number
  companyId: number
  name: string
  createdAt: string
}

export type ProjectPatch = Partial<Pick<Project, 'name' | 'companyId'>>

export type WorkspaceScope =
  | { type: 'all' }
  | { type: 'company'; companyId: number }
  | { type: 'project'; projectId: number }
