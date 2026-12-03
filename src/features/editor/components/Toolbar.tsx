import { downloadJson, exportPng } from '../export'
import { useEditor } from '../EditorProvider'
import { clearEditor } from '../storage'
import type { Tool } from '../types'

const TOOLS: { id: Tool; label: string; shortcut: string }[] = [
  { id: 'select', label: 'Select', shortcut: 'V' },
  { id: 'frame', label: 'Frame', shortcut: 'F' },
  { id: 'rectangle', label: 'Rectangle', shortcut: 'R' },
  { id: 'ellipse', label: 'Ellipse', shortcut: 'O' },
  { id: 'text', label: 'Text', shortcut: 'T' },
]

export function Toolbar() {
  const { state, dispatch } = useEditor()
  const selected = state.selectedId ? state.document.nodes[state.selectedId] : null

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/10 bg-[#2c2c2c] px-3">
      <div className="mr-2 text-sm font-semibold tracking-tight text-white">Wireframe</div>
      <div className="flex items-center gap-1" role="toolbar" aria-label="Tools">
        {TOOLS.map((tool) => (
          <button
            key={tool.id}
            type="button"
            aria-pressed={state.tool === tool.id}
            title={`${tool.label} (${tool.shortcut})`}
            className={`h-8 rounded-md px-2.5 text-xs ${
              state.tool === tool.id ? 'bg-[#0d99ff] text-white' : 'text-zinc-300 hover:bg-white/10'
            }`}
            onClick={() => dispatch({ type: 'tool', tool: tool.id })}
          >
            {tool.label}
            <span className="ml-1 text-[10px] opacity-70">{tool.shortcut}</span>
          </button>
        ))}
      </div>
      <div className="mx-2 h-5 w-px bg-white/10" />
      <button
        type="button"
        className="h-8 rounded-md px-2.5 text-xs text-zinc-300 hover:bg-white/10 disabled:opacity-40"
        disabled={state.past.length === 0}
        onClick={() => dispatch({ type: 'undo' })}
      >
        Undo
      </button>
      <button
        type="button"
        className="h-8 rounded-md px-2.5 text-xs text-zinc-300 hover:bg-white/10 disabled:opacity-40"
        disabled={state.future.length === 0}
        onClick={() => dispatch({ type: 'redo' })}
      >
        Redo
      </button>
      <div className="ml-auto flex items-center gap-1">
        <button
          type="button"
          className="h-8 rounded-md px-2.5 text-xs text-zinc-300 hover:bg-white/10"
          title={selected?.type === 'frame' ? 'Export the selected frame as PNG' : 'Export the canvas as PNG'}
          onClick={() => exportPng(state.document, state.selectedId)}
        >
          Export PNG
        </button>
        <button
          type="button"
          className="h-8 rounded-md px-2.5 text-xs text-zinc-300 hover:bg-white/10"
          onClick={() => downloadJson(state.document)}
        >
          Export JSON
        </button>
        <button
          type="button"
          className="h-8 rounded-md px-2.5 text-xs text-zinc-300 hover:bg-white/10"
          onClick={() => {
            if (!window.confirm('Reset the canvas to the starter wireframes?')) return
            clearEditor()
            dispatch({ type: 'reset' })
          }}
        >
          Reset
        </button>
      </div>
    </header>
  )
}
