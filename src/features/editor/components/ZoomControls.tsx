export function ZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
}: {
  zoom: number
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
}) {
  return (
    <div
      className="absolute right-3 bottom-3 flex items-center gap-1 rounded-lg border border-white/10 bg-[#2c2c2c]/95 p-1 shadow-lg"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button type="button" aria-label="Zoom out" className="h-7 w-7 rounded-md text-zinc-200 hover:bg-white/10" onClick={onZoomOut}>
        −
      </button>
      <span className="w-12 text-center text-xs text-zinc-200" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <button type="button" aria-label="Zoom in" className="h-7 w-7 rounded-md text-zinc-200 hover:bg-white/10" onClick={onZoomIn}>
        +
      </button>
      <button type="button" className="h-7 rounded-md px-2 text-xs text-zinc-200 hover:bg-white/10" onClick={onFit}>
        Fit
      </button>
    </div>
  )
}
