export type EngineStatus = 'loading' | 'error' | 'ready'

export interface LayerInfo {
  id: number
  name: string
  type: string
  parentId: number
  x: number
  y: number
  width: number
  height: number
  depth: number
  color: string
  selected: boolean
}

export interface EngineHandle {
  init(canvasSelector: string): boolean
  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void
  render(): void
  panBy(dx: number, dy: number): void
  zoomAt(screenX: number, screenY: number, factor: number): void
  setCamera(panX: number, panY: number, zoom: number): void
  pointerDown(screenX: number, screenY: number, panMode: boolean): void
  pointerMove(screenX: number, screenY: number): void
  pointerUp(): void
  hitTest(screenX: number, screenY: number): number
  select(id: number): void
  removeSelected(): boolean
  updatePosition(id: number, x: number, y: number): boolean
  addRect(): number
  setTool(tool: string): void
  spawn(command: string): number
  loadFig(bytes: string): boolean
  importFigmaBuffer(bytes: Uint8Array, screenX: number, screenY: number): number
  importError(): string
  layersJson(): string
  panX(): number
  panY(): number
  zoom(): number
  delete(): void
}

export interface EngineModule {
  CanvasEngine: new () => EngineHandle
}

export type EngineFactory = (options?: {
  locateFile?: (path: string) => string
}) => Promise<EngineModule>
