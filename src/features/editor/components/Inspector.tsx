import { useEffect, useState, type ReactNode } from 'react'
import { useEditor } from '../EditorProvider'
import type { AlignMode, NodePatch, SceneNode, TextAlign } from '../types'

export function Inspector() {
  const { state, dispatch } = useEditor()
  const node = state.selectedIds.length === 1 ? state.document.nodes[state.selectedIds[0]] : null

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-white/10 bg-[#2c2c2c]">
      <div className="border-b border-white/10 px-3 py-2 text-[11px] font-semibold tracking-wide text-zinc-400">
        PROPERTIES
      </div>
      {state.selectedIds.length > 1 ? (
        <div className="min-h-0 flex-1 overflow-auto px-3 py-3">
          <p className="mb-3 text-sm text-white">{state.selectedIds.length} layers selected</p>
          <Section title="Align">
            <div className="grid grid-cols-3 gap-1">
              {ALIGN_ACTIONS.map((action) => (
                <button
                  key={action.mode}
                  type="button"
                  className="h-8 rounded-md bg-white/5 text-[11px] text-zinc-200 hover:bg-white/10"
                  onClick={() => dispatch({ type: 'align', mode: action.mode })}
                >
                  {action.label}
                </button>
              ))}
            </div>
          </Section>
        </div>
      ) : node ? (
        <div className="min-h-0 flex-1 overflow-auto px-3 py-3">
          <p className="mb-3 truncate text-sm text-white">{node.name}</p>
          {node.locked && <p className="mb-3 text-xs text-zinc-400">This layer is locked. Unlock it from the layers panel.</p>}
          <fieldset disabled={node.locked} className="min-w-0 border-0 p-0 disabled:opacity-50">
          <Section title="Position">
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="X" value={node.x} onCommit={(x) => commit(dispatch, node, { x })} />
              <NumberField label="Y" value={node.y} onCommit={(y) => commit(dispatch, node, { y })} />
              <NumberField label="W" value={node.width} min={8} onCommit={(width) => commit(dispatch, node, { width })} />
              <NumberField label="H" value={node.height} min={8} onCommit={(height) => commit(dispatch, node, { height })} />
              <NumberField
                label="Rotation"
                value={node.rotation}
                onCommit={(rotation) => commit(dispatch, node, { rotation })}
              />
              {node.type !== 'ellipse' && node.type !== 'text' && (
                <NumberField
                  label="Radius"
                  value={node.cornerRadius}
                  min={0}
                  onCommit={(cornerRadius) => commit(dispatch, node, { cornerRadius })}
                />
              )}
            </div>
          </Section>
          <Section title="Appearance">
            <ColorField
              label={node.type === 'text' ? 'Color' : 'Fill'}
              value={node.fill}
              onChange={(fill) => commit(dispatch, node, { fill })}
            />
            {node.type !== 'text' && (
              <ColorField
                label="Stroke"
                value={node.stroke}
                onChange={(stroke) => commit(dispatch, node, { stroke })}
              />
            )}
            {node.type !== 'text' && (
              <NumberField
                label="Stroke width"
                value={node.strokeWidth}
                min={0}
                onCommit={(strokeWidth) => commit(dispatch, node, { strokeWidth })}
              />
            )}
            <NumberField
              label="Opacity %"
              value={Math.round(node.opacity * 100)}
              min={0}
              max={100}
              onCommit={(opacity) => commit(dispatch, node, { opacity: opacity / 100 })}
            />
          </Section>
          {node.type === 'text' && (
            <Section title="Text">
              <label className="mb-2 block text-[11px] text-zinc-400">
                Content
                <textarea
                  className="mt-1 h-20 w-full resize-none rounded-md border border-white/10 bg-[#1e1e1e] px-2 py-1.5 text-xs text-white outline-none"
                  value={node.text}
                  onChange={(event) =>
                    dispatch({ type: 'patch', id: node.id, patch: { text: event.target.value }, record: true })
                  }
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label="Size"
                  value={node.fontSize}
                  min={8}
                  onCommit={(fontSize) => commit(dispatch, node, { fontSize })}
                />
                <label className="text-[11px] text-zinc-400">
                  Weight
                  <select
                    aria-label="Font weight"
                    className="mt-1 h-8 w-full rounded-md border border-white/10 bg-[#1e1e1e] px-2 text-xs text-white"
                    value={node.fontWeight}
                    onChange={(event) =>
                      commit(dispatch, node, { fontWeight: Number(event.target.value) as SceneNode['fontWeight'] })
                    }
                  >
                    <option value={400}>Regular</option>
                    <option value={500}>Medium</option>
                    <option value={600}>Semibold</option>
                    <option value={700}>Bold</option>
                  </select>
                </label>
              </div>
              <div className="mt-2 flex gap-1" role="group" aria-label="Text alignment">
                {(['left', 'center', 'right'] as TextAlign[]).map((align) => (
                  <button
                    key={align}
                    type="button"
                    aria-pressed={node.textAlign === align}
                    className={`h-7 flex-1 rounded-md text-[11px] capitalize ${
                      node.textAlign === align ? 'bg-[#0d99ff] text-white' : 'bg-white/5 text-zinc-300'
                    }`}
                    onClick={() => commit(dispatch, node, { textAlign: align })}
                  >
                    {align}
                  </button>
                ))}
              </div>
            </Section>
          )}
          </fieldset>
        </div>
      ) : (
        <p className="px-3 py-6 text-xs leading-5 text-zinc-500">Select a layer to edit position, color, and type.</p>
      )}
    </aside>
  )
}

const ALIGN_ACTIONS: { mode: AlignMode; label: string }[] = [
  { mode: 'left', label: 'Left' },
  { mode: 'center', label: 'Center' },
  { mode: 'right', label: 'Right' },
  { mode: 'top', label: 'Top' },
  { mode: 'middle', label: 'Middle' },
  { mode: 'bottom', label: 'Bottom' },
  { mode: 'distribute-h', label: 'Space H' },
  { mode: 'distribute-v', label: 'Space V' },
]

function commit(
  dispatch: ReturnType<typeof useEditor>['dispatch'],
  node: SceneNode,
  patch: NodePatch,
) {
  dispatch({ type: 'patch', id: node.id, patch, record: true })
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4 border-t border-white/10 pt-3 first:border-t-0 first:pt-0">
      <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-zinc-500">{title}</h2>
      {children}
    </section>
  )
}

function NumberField({
  label,
  value,
  min,
  max,
  onCommit,
}: {
  label: string
  value: number
  min?: number
  max?: number
  onCommit: (value: number) => void
}) {
  const [text, setText] = useState(() => formatNumber(value))

  useEffect(() => {
    setText(formatNumber(value))
  }, [value])

  return (
    <label className="text-[11px] text-zinc-400">
      {label}
      <input
        aria-label={label}
        className="mt-1 h-8 w-full rounded-md border border-white/10 bg-[#1e1e1e] px-2 text-xs text-white outline-none"
        inputMode="decimal"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const next = Number(text)
          if (!Number.isFinite(next)) {
            setText(formatNumber(value))
            return
          }
          const clamped = Math.min(max ?? next, Math.max(min ?? next, next))
          onCommit(clamped)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </label>
  )
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const hex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#000000'
  return (
    <label className="mb-2 flex items-center justify-between text-[11px] text-zinc-400">
      {label}
      <span className="flex items-center gap-2">
        <input
          aria-label={label}
          type="color"
          className="h-7 w-9 cursor-pointer rounded border border-white/10 bg-transparent"
          value={hex}
          onChange={(event) => onChange(event.target.value)}
        />
        <span className="w-16 text-xs text-zinc-300">{hex}</span>
      </span>
    </label>
  )
}

function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100)
}
