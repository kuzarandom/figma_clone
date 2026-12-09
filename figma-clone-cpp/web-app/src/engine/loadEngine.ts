import type { EngineFactory, EngineHandle, LayerInfo } from './types'

export async function loadEngine(): Promise<EngineHandle> {
  let factory: EngineFactory | undefined
  try {
    const importer = new Function('return import("/engine.js?v=5")') as () => Promise<{
      default?: EngineFactory
    }>
    const module = await importer()
    factory = module.default
  } catch {
    throw new Error('หา /engine.js ไม่เจอ — คอมไพล์ engine-cpp ก่อน')
  }
  if (!factory) throw new Error('engine.js ไม่มี default export')

  const wasm = await factory({
    locateFile: (path) => `/${path}?v=5`,
  })
  if (typeof wasm.CanvasEngine !== 'function') {
    throw new Error('ไม่พบ binding CanvasEngine')
  }

  const engine = new wasm.CanvasEngine()
  ;(window as unknown as { __figmaEngine?: EngineHandle }).__figmaEngine = engine
  const ok = engine.init('#skia-canvas')
  if (!ok) {
    engine.delete()
    throw new Error('สร้าง WebGL2 ไม่สำเร็จ')
  }
  return engine
}

export function readLayers(engine: EngineHandle): LayerInfo[] {
  try {
    const parsed: unknown = JSON.parse(engine.layersJson())
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isLayerInfo)
  } catch {
    return []
  }
}

function isLayerInfo(value: unknown): value is LayerInfo {
  if (typeof value !== 'object' || value === null) return false
  const layer = value as Partial<LayerInfo>
  return typeof layer.id === 'number' && typeof layer.name === 'string' && typeof layer.type === 'string'
}
