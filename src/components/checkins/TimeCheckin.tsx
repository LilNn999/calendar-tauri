import { useState } from 'react'
import { Clock, Trash2 } from 'lucide-react'
import { DateTimeInput } from '@/components/DateTimeInput'
import type { CheckinDefinition } from '@shared/types'

interface TimeCheckinProps {
  definition: CheckinDefinition
  value: string
  onChange: (value: string) => void
  /** 悬停显示的删除按钮（归档该打卡） */
  onDelete?: () => void
}

export function TimeCheckin({ definition, value, onChange, onDelete }: TimeCheckinProps) {
  const [local, setLocal] = useState(value)

  const handleChange = (v: string) => {
    setLocal(v)
    onChange(v)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="group flex items-center gap-1 text-xs text-muted-foreground">
        <Clock className="h-3 w-3" />
        <span className="flex-1">{definition.name}</span>
        {onDelete && (
          <button
            onClick={onDelete}
            title="删除该打卡"
            className="shrink-0 h-5 w-5 flex items-center justify-center rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
      <DateTimeInput type="time" label={definition.name} value={local} onChange={(e) => handleChange(e.target.value)} />
    </div>
  )
}
