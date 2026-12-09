import { useRef, useState, type DragEvent as ReactDragEvent, type RefObject } from 'react'
import { isDescendant } from '../geometry'
import { useEditor } from '../EditorProvider'

export function LayersPanel() {
  const { state, dispatch } = useEditor()
  const draggingId = useRef<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)

  const dropOn = (targetId: string, event: ReactDragEvent<HTMLDivElement>) => {
    const dragId = draggingId.current
    if (!dragId || dragId === targetId) return
    if (isDescendant(state.document, targetId, dragId)) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - rect.top) / rect.height
    const target = state.document.nodes[targetId]
    if (target.type === 'frame' && ratio > 0.25 && ratio < 0.75) {
      dispatch({
        type: 'reorder',
        id: dragId,
        parentId: targetId,
        index: target.childIds.filter((id) => id !== dragId).length,
      })
      return
    }
    const parentId = target.parentId
    const siblings = (parentId ? state.document.nodes[parentId].childIds : state.document.rootIds).filter(
      (id) => id !== dragId,
    )
    let index = siblings.indexOf(targetId)
    if (index < 0) index = siblings.length
    else if (ratio > 0.5) index += 1
    dispatch({ type: 'reorder', id: dragId, parentId, index })
  }

  const move = (id: string, direction: -1 | 1) => {
    const node = state.document.nodes[id]
    const siblings = node.parentId ? state.document.nodes[node.parentId].childIds : state.document.rootIds
    const index = siblings.indexOf(id)
    const next = index + direction
    if (next < 0 || next >= siblings.length) return
    dispatch({ type: 'reorder', id, parentId: node.parentId, index: next })
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/10 bg-[#2c2c2c]">
      <div className="border-b border-white/10 px-3 py-2 text-[11px] font-semibold tracking-wide text-zinc-400">
        LAYERS
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {state.document.rootIds.length === 0 ? (
          <p className="px-3 py-6 text-xs text-zinc-500">The canvas is empty. Draw a frame to start.</p>
        ) : (
          [...state.document.rootIds].reverse().map((id) => (
            <LayerRow
              key={id}
              id={id}
              depth={0}
              renamingId={renamingId}
              draggingId={draggingId}
              onRename={setRenamingId}
              onDrop={dropOn}
              onMove={move}
            />
          ))
        )}
      </div>
    </aside>
  )
}

function LayerRow({
  id,
  depth,
  renamingId,
  draggingId,
  onRename,
  onDrop,
  onMove,
}: {
  id: string
  depth: number
  renamingId: string | null
  draggingId: RefObject<string | null>
  onRename: (id: string | null) => void
  onDrop: (targetId: string, event: ReactDragEvent<HTMLDivElement>) => void
  onMove: (id: string, direction: -1 | 1) => void
}) {
  const { state, dispatch } = useEditor()
  const node = state.document.nodes[id]
  if (!node) return null
  const selected = state.selectedIds.includes(id)

  return (
    <div>
      <div
        className={`group flex items-center gap-1 pr-1 ${selected ? 'bg-[#0d99ff]/25' : 'hover:bg-white/5'}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        draggable={renamingId !== id}
        onDragStart={() => {
          draggingId.current = id
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          onDrop(id, event)
          draggingId.current = null
        }}
        onClick={(event) => {
          const ids = event.shiftKey
            ? state.selectedIds.includes(id)
              ? state.selectedIds.filter((selectedId) => selectedId !== id)
              : [...state.selectedIds, id]
            : [id]
          dispatch({ type: 'select', ids })
        }}
      >
        <button
          type="button"
          aria-label={node.visible ? 'Hide layer' : 'Show layer'}
          className="h-7 w-6 shrink-0 text-xs text-zinc-400"
          onClick={(event) => {
            event.stopPropagation()
            dispatch({ type: 'patch', id, patch: { visible: !node.visible }, record: true })
          }}
        >
          {node.visible ? '●' : '○'}
        </button>
        <button
          type="button"
          aria-label={node.locked ? 'Unlock layer' : 'Lock layer'}
          className={`h-7 w-6 shrink-0 text-[10px] ${node.locked ? 'text-[#0d99ff]' : 'text-zinc-500'}`}
          onClick={(event) => {
            event.stopPropagation()
            dispatch({ type: 'patch', id, patch: { locked: !node.locked }, record: true })
          }}
        >
          {node.locked ? '▣' : '□'}
        </button>
        {renamingId === id ? (
          <input
            autoFocus
            aria-label="Layer name"
            className="h-7 min-w-0 flex-1 bg-transparent text-xs text-white outline-none"
            defaultValue={node.name}
            onClick={(event) => event.stopPropagation()}
            onBlur={(event) => {
              const name = event.target.value.trim() || node.name
              dispatch({ type: 'patch', id, patch: { name }, record: true })
              onRename(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') onRename(null)
            }}
          />
        ) : (
          <button
            type="button"
            className={`h-7 min-w-0 flex-1 truncate text-left text-xs ${node.visible ? 'text-zinc-100' : 'text-zinc-500'}`}
            onDoubleClick={(event) => {
              event.stopPropagation()
              onRename(id)
            }}
          >
            {node.name}
          </button>
        )}
        <button
          type="button"
          aria-label="Move layer up"
          className="hidden h-6 w-5 text-[10px] text-zinc-400 group-hover:block"
          onClick={(event) => {
            event.stopPropagation()
            onMove(id, 1)
          }}
        >
          ↑
        </button>
        <button
          type="button"
          aria-label="Move layer down"
          className="hidden h-6 w-5 text-[10px] text-zinc-400 group-hover:block"
          onClick={(event) => {
            event.stopPropagation()
            onMove(id, -1)
          }}
        >
          ↓
        </button>
      </div>
      {node.childIds.length > 0 &&
        [...node.childIds].reverse().map((childId) => (
          <LayerRow
            key={childId}
            id={childId}
            depth={depth + 1}
            renamingId={renamingId}
            draggingId={draggingId}
            onRename={onRename}
            onDrop={onDrop}
            onMove={onMove}
          />
        ))}
    </div>
  )
}
