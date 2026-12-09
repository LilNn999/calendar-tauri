import { Flame } from 'lucide-react'
import { cn } from '@/lib/utils'

interface StreakBadgeProps {
  streak: number
  className?: string
}

export function StreakBadge({ streak, className }: StreakBadgeProps) {
  if (streak === 0) return null

  const isHot = streak >= 7

  return (
    <div
      className={cn(
        'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold shadow-sm',
        isHot
          ? 'bg-primary text-primary-foreground border-transparent shadow-raised'
          : 'bg-warning/10 text-warning-fg border border-warning/20',
        className
      )}
    >
      <Flame className="h-4 w-4" />
      <span>{streak} 天连续</span>
    </div>
  )
}
