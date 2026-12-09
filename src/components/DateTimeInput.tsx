import { useRef } from 'react'
import { Calendar, Clock } from 'lucide-react'
import { Input, type InputProps } from '@/components/ui/input'
import { cn } from '@/lib/utils'

interface DateTimeInputProps extends Omit<InputProps, 'type' | 'onClick' | 'aria-label'> {
  type: 'date' | 'time'
  label: string
  compact?: boolean
}

export function DateTimeInput({ type, label, compact = false, className, disabled, readOnly, ...props }: DateTimeInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const hasPickerButton = typeof HTMLInputElement.prototype.showPicker === 'function'
    && CSS.supports('selector(::-webkit-calendar-picker-indicator)')
  const Icon = type === 'time' ? Clock : Calendar
  const pickerLabel = type === 'time' ? '选择时间' : '选择日期'

  function openPicker() {
    const input = inputRef.current
    if (!input || input.disabled || input.readOnly) return
    input.focus({ preventScroll: true })
    try {
      // WebView2 要求在用户点击的事件内同步打开原生面板。
      input.showPicker()
    } catch {
      // 面板无法打开时，焦点留在原生输入框供键盘编辑。
    }
  }

  return (
    <div className={cn('relative min-w-0 w-full', className)}>
      <Input
        {...props}
        ref={inputRef}
        type={type}
        aria-label={label}
        disabled={disabled}
        readOnly={readOnly}
        onClick={hasPickerButton && type === 'time' ? openPicker : undefined}
        className={cn(
          'min-w-0 rounded-xl text-control-fg',
          compact && 'h-7 rounded-lg px-1.5 text-xs',
          hasPickerButton && 'native-picker-input',
          hasPickerButton && (compact ? 'pe-7' : 'pe-9'),
        )}
      />
      {hasPickerButton && (
        <button
          type="button"
          onClick={openPicker}
          disabled={disabled || readOnly}
          aria-label={`${pickerLabel}（${label}）`}
          title={pickerLabel}
          className={cn(
            'native-picker-trigger absolute top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-control-fg transition-colors',
            'hover:bg-control-hover-bg hover:text-action-foreground hover:ring-1 hover:ring-current focus-visible:bg-control-hover-bg focus-visible:text-action-foreground focus-visible:outline-2 focus-visible:outline-current disabled:cursor-not-allowed disabled:opacity-50',
            compact ? 'end-0.5 size-6' : 'end-1 size-7',
          )}
        >
          <Icon aria-hidden="true" className={compact ? 'size-3.5' : 'size-4'} />
        </button>
      )}
    </div>
  )
}
