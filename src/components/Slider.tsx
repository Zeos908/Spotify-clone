import { useState } from 'react'

interface Props {
  value: number
  max: number
  step?: number
  label: string
  /** Called once the user lets go (seek), or on every move when `live` (volume). */
  onCommit: (value: number) => void
  live?: boolean
  onDrag?: (value: number | null) => void
  className?: string
}

/** A styled range input whose filled part tracks the value. */
export function Slider({ value, max, step = 1, label, onCommit, live, onDrag, className = '' }: Props) {
  const [drag, setDrag] = useState<number | null>(null)
  const v = drag ?? value
  const pct = max > 0 ? Math.min(100, (v / max) * 100) : 0

  const commit = () => {
    if (drag == null) return
    if (!live) onCommit(drag)
    setDrag(null)
    onDrag?.(null)
  }

  return (
    <input
      type="range"
      className={`slider ${className}`}
      aria-label={label}
      min={0}
      max={max || 1}
      step={step}
      value={v}
      style={{ ['--fill' as string]: `${pct}%` }}
      onChange={(e) => {
        const n = Number(e.target.value)
        if (live) onCommit(n)
        setDrag(n)
        onDrag?.(n)
      }}
      onPointerUp={commit}
      onKeyUp={commit}
      onBlur={commit}
    />
  )
}
