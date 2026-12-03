import type { ToolId } from '../tools/catalog'

interface ToolIconProps {
  name: ToolId | 'draw' | 'actions' | 'braces'
}

export function ToolIcon({ name }: ToolIconProps) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  }
  if (name === 'move') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path fill="currentColor" d="M3 2.2 13 8.2 8.2 9.1 6.6 13.6 3 2.2Z" />
      </svg>
    )
  }
  if (name === 'hand') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M6 7.2V3.8a.8.8 0 0 1 1.6 0V7M7.6 7V3.2a.8.8 0 0 1 1.6 0V7M9.2 7V4a.8.8 0 0 1 1.6 0v5.1c0 2.2-1.5 3.9-3.6 3.9-1.6 0-2.6-.7-3.3-1.8L2.8 9.4a.9.9 0 0 1 1.3-1.2L6 9.2" />
      </svg>
    )
  }
  if (name === 'scale') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3" />
      </svg>
    )
  }
  if (name === 'frame' || name === 'section') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M6 3.2h4M6 12.8h4M3.2 6v4M12.8 6v4M5.2 5.2h5.6v5.6H5.2z" />
      </svg>
    )
  }
  if (name === 'slice') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M3 8h10M8 3v10" />
        <rect {...common} x="3.2" y="3.2" width="9.6" height="9.6" />
      </svg>
    )
  }
  if (name === 'rectangle') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect {...common} x="2.6" y="3.4" width="10.8" height="9.2" rx="0.4" />
      </svg>
    )
  }
  if (name === 'line' || name === 'measurement') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M3 12.5 13 3.5" />
      </svg>
    )
  }
  if (name === 'arrow') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M3 12.5 12.2 3.8M8.2 3.4H12.6V7.8" />
      </svg>
    )
  }
  if (name === 'ellipse') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle {...common} cx="8" cy="8" r="5.2" />
      </svg>
    )
  }
  if (name === 'polygon') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M8 2.4 13.4 6.2 11.4 13H4.6L2.6 6.2 8 2.4Z" />
      </svg>
    )
  }
  if (name === 'star') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M8 2.2 9.6 6.2H13.8L10.4 8.7 11.7 12.8 8 10.3 4.3 12.8 5.6 8.7 2.2 6.2H6.4L8 2.2Z" />
      </svg>
    )
  }
  if (name === 'image') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect {...common} x="2.4" y="3.2" width="11.2" height="9.6" rx="0.6" />
        <path {...common} d="M4 11.2 6.6 8.4 8.4 10.2 10.2 7.6 12.2 11.2" />
      </svg>
    )
  }
  if (name === 'pen' || name === 'pencil' || name === 'draw') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M3.2 12.6 4 9.2 10.6 2.6a1.2 1.2 0 0 1 1.7 0l1.1 1.1a1.2 1.2 0 0 1 0 1.7L6.8 12l-3.6.6Z" />
      </svg>
    )
  }
  if (name === 'text') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M3.2 3.4h9.6M8 3.4v9.4M5.6 12.8h4.8" />
      </svg>
    )
  }
  if (name === 'annotation') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M8 2.4v8.2M5.2 4.6 8 2.4l2.8 2.2M4 13.2h8" />
      </svg>
    )
  }
  if (name === 'comment' || name === 'braces') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path {...common} d="M6.2 3.2c-1.4 0-2 .8-2 1.8v1.6c0 .7-.4 1-1 1.2.6.2 1 .5 1 1.2v1.6c0 1 .6 1.8 2 1.8M9.8 3.2c1.4 0 2 .8 2 1.8v1.6c0 .7.4 1 1 1.2-.6.2-1 .5-1 1.2v1.6c0 1-.6 1.8-2 1.8" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path {...common} d="M8 2.2 9 5.4l3.4.3-2.6 2.2.8 3.3L8 9.6 5.4 11.2l.8-3.3L3.6 5.7l3.4-.3L8 2.2Z" />
      <path {...common} d="M12.2 2.4 12.6 3.6 13.8 4 12.6 4.4 12.2 5.6 11.8 4.4 10.6 4 11.8 3.6 12.2 2.4Z" />
    </svg>
  )
}
