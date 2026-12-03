import type { LayerInfo } from '../engine/types'

interface LayersPanelProps {
  status: 'loading' | 'error' | 'ready'
  error: string | null
  layers: LayerInfo[]
  onSelect: (id: number) => void
}

export function LayersPanel({ status, error, layers, onSelect }: LayersPanelProps) {
  return (
    <aside className="layers" aria-label="เลเยอร์">
      <div className="layers-head">
        <h2>Layers</h2>
      </div>
      <div className="layers-body" aria-live="polite">
        {status === 'loading' && <p className="state">กำลังโหลด WASM…</p>}
        {status === 'error' && <p className="state state-error">{error}</p>}
        {status === 'ready' && layers.length === 0 && (
          <p className="state">ยังไม่มีเลเยอร์ เลือกเครื่องมือแล้วลากบนแคนวาส</p>
        )}
        {status === 'ready' && layers.length > 0 && (
          <ul>
            {layers.map((layer) => (
              <li key={layer.id}>
                <button
                  type="button"
                  className={layer.selected ? 'layer selected' : 'layer'}
                  style={{ paddingLeft: 12 + layer.depth * 14 }}
                  aria-pressed={layer.selected}
                  onClick={() => onSelect(layer.id)}
                >
                  <span className="swatch" style={{ background: layer.color }} />
                  <span className="layer-name">{layer.name}</span>
                  <span className="layer-type">{layer.type}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
