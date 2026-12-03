import { useEffect } from 'react'
import { useEditor } from '../EditorProvider'
import type { Tool } from '../types'
import { CanvasViewport } from './CanvasViewport'
import { Inspector } from './Inspector'
import { LayersPanel } from './LayersPanel'
import { Toolbar } from './Toolbar'

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  f: 'frame',
  r: 'rectangle',
  o: 'ellipse',
  t: 'text',
}

export function EditorShell() {
  const { state, dispatch } = useEditor()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && key === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'y') {
        event.preventDefault()
        dispatch({ type: 'redo' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'd') {
        event.preventDefault()
        dispatch({ type: 'duplicate' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'c') {
        event.preventDefault()
        dispatch({ type: 'copy' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'v') {
        event.preventDefault()
        dispatch({ type: 'paste' })
        return
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && state.selectedIds.length > 0) {
        event.preventDefault()
        dispatch({ type: 'delete-selected' })
        return
      }
      if (event.key === 'Escape') {
        if (state.selectedIds.length > 0) dispatch({ type: 'select', ids: [] })
        else if (state.scopeId) {
          dispatch({ type: 'scope', id: state.document.nodes[state.scopeId]?.parentId ?? null })
        }
        return
      }
      if (event.key.startsWith('Arrow') && state.selectedIds.length > 0) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
        if (dx !== 0 || dy !== 0) dispatch({ type: 'nudge', dx, dy })
        return
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey && TOOL_KEYS[key]) {
        event.preventDefault()
        dispatch({ type: 'tool', tool: TOOL_KEYS[key] })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dispatch, state.document, state.scopeId, state.selectedIds])

  return (
    <main className="flex h-full min-h-0 flex-col bg-[#1e1e1e] text-zinc-100">
      <Toolbar />
      <div className="flex min-h-0 flex-1">
        <LayersPanel />
        <CanvasViewport />
        <Inspector />
      </div>
    </main>
  )
}
