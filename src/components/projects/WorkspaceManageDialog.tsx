import { useId, useRef, useState, type FormEvent } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { normalizeCompanyName, normalizeProjectName } from '@/lib/projects'
import { useProjectStore } from '@/store/useProjectStore'
import type { Company, Project, ProjectPatch } from '@shared/types'

export type WorkspaceEditor =
  | { type: 'create-company' }
  | { type: 'rename-company'; company: Company }
  | { type: 'create-project'; companyId: number }
  | { type: 'edit-project'; project: Project }

const TITLES: Record<WorkspaceEditor['type'], string> = {
  'create-company': '新建公司',
  'rename-company': '重命名公司',
  'create-project': '新建项目',
  'edit-project': '编辑项目',
}

interface WorkspaceManageDialogProps {
  editor: WorkspaceEditor
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}

export function WorkspaceManageDialog({ editor, onClose, onCloseAutoFocus }: WorkspaceManageDialogProps) {
  const { companies, createCompany, renameCompany, createProject, updateProject } = useProjectStore()
  const { addToast } = useToast()
  const fieldId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const initialName = editor.type === 'rename-company' ? editor.company.name : editor.type === 'edit-project' ? editor.project.name : ''
  const projectForm = editor.type === 'create-project' || editor.type === 'edit-project'
  const creating = editor.type === 'create-company' || editor.type === 'create-project'
  const [name, setName] = useState(initialName)
  const [companyId, setCompanyId] = useState(editor.type === 'create-project' ? editor.companyId : editor.type === 'edit-project' ? editor.project.companyId : 0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError('')
    try {
      const normalized = projectForm ? normalizeProjectName(name) : normalizeCompanyName(name)
      setSaving(true)
      switch (editor.type) {
        case 'create-company':
          await createCompany(normalized)
          break
        case 'rename-company':
          if (initialName !== normalized) await renameCompany(editor.company.id, normalized)
          break
        case 'create-project':
          await createProject(normalized, companyId)
          break
        case 'edit-project': {
          const patch: ProjectPatch = {}
          if (initialName !== normalized) patch.name = normalized
          if (editor.project.companyId !== companyId) patch.companyId = companyId
          if (patch.name !== undefined || patch.companyId !== undefined) {
            await updateProject(editor.project.id, patch)
          }
          break
        }
      }
      const selectionError = creating ? useProjectStore.getState().error : null
      if (selectionError) addToast({ title: selectionError, variant: 'destructive' })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-[100] bg-background/65 backdrop-blur-sm"
          onMouseDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[101] w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl border border-border-subtle bg-surface-raised text-card-foreground shadow-float outline-none"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            inputRef.current?.focus()
            if (initialName) inputRef.current?.select()
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          onMouseDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Dialog.Title className="px-4 pt-4 text-base font-semibold">{TITLES[editor.type]}</Dialog.Title>
          <form onSubmit={(event) => { void save(event) }}>
            <div className="space-y-3 px-4 py-4">
              {projectForm && (
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                  所属公司
                  <select value={companyId} disabled={saving}
                    onChange={(event) => { setCompanyId(Number(event.target.value)); setError('') }}
                    className="control-inset h-9 w-full rounded-xl bg-background px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring">
                    {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
                  </select>
                </label>
              )}
              <div className="space-y-1.5">
                <label htmlFor={fieldId} className="block text-xs text-muted-foreground">{projectForm ? '项目名称' : '公司名称'}</label>
                <Input
                  ref={inputRef}
                  id={fieldId}
                  value={name}
                  disabled={saving}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={`${fieldId}-feedback`}
                  onChange={(event) => { setName(event.target.value); setError('') }}
                />
                {error
                  ? <p id={`${fieldId}-feedback`} role="alert" className="text-xs text-destructive">{error}</p>
                  : <p id={`${fieldId}-feedback`} className="text-[11px] text-muted-foreground">1–40 个字</p>}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border-subtle bg-surface-subtle/70 px-4 py-3">
              <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
              <Button type="submit" size="sm" disabled={saving}>{saving ? '保存中…' : creating ? '创建并切换' : '保存'}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
