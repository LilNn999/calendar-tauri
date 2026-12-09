import { DateTimeInput } from '@/components/DateTimeInput'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import type { CheckinDefinition, CheckinEntry } from '@shared/types'

interface WidgetCheckinRowProps {
  definitions: CheckinDefinition[]
  entries: CheckinEntry[]
  onChange: (defId: number, value: string) => void
}

export function WidgetCheckinRow({ definitions, entries, onChange }: WidgetCheckinRowProps) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[10px] font-medium text-muted-foreground">今日打卡</span>
      {definitions.map((def) => {
        const entry = entries.find((e) => e.definitionId === def.id)
        const value = entry?.value ?? ''

        return (
          <div key={def.id} className="control-inset flex items-center gap-2 rounded-xl px-2 py-1.5 bg-checkin-bg/60 hover:bg-checkin-bg transition-colors">
            <span className="text-xs flex-1 truncate text-foreground">{def.name}</span>
            {def.type === 'boolean' && (
              <Switch
                checked={value === 'true'}
                onCheckedChange={(v) => onChange(def.id, v ? 'true' : 'false')}
              />
            )}
            {def.type === 'numeric' && (
              <div className="flex items-center gap-1">
                <Input
                  type="number"
                  min={0}
                  value={value}
                  onChange={(e) => {
                    // 数值型打卡不允许负值
                    if (e.target.value.startsWith('-')) return
                    onChange(def.id, e.target.value)
                  }}
                  placeholder="0"
                  className="w-14 h-6 text-xs text-right px-1.5"
                />
                {def.unit && <span className="text-[10px] text-muted-foreground">{def.unit}</span>}
              </div>
            )}
            {def.type === 'text' && (
              <Input
                type="text"
                value={value}
                onChange={(e) => onChange(def.id, e.target.value)}
                placeholder="记录…"
                className="w-24 h-6 text-xs"
              />
            )}
            {def.type === 'time' && (
              <DateTimeInput
                type="time"
                label={def.name}
                compact
                className="w-28 shrink-0"
                value={value}
                onChange={(e) => onChange(def.id, e.target.value)}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
