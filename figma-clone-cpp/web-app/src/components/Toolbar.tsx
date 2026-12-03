interface ToolbarProps {
  zoom: number
  ready: boolean
}

export function Toolbar({ zoom, ready }: ToolbarProps) {
  const label = ready ? `${Math.round(zoom * 100)}%` : '—'
  return (
    <div className="zoom-chip" aria-live="polite">
      {label}
    </div>
  )
}
