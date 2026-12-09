export type Tool = 'select' | 'frame' | 'rectangle' | 'ellipse' | 'text'

export type NodeType = 'frame' | 'rectangle' | 'ellipse' | 'text'

export type TextAlign = 'left' | 'center' | 'right'

export type FontWeight = 400 | 500 | 600 | 700

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export interface SceneNode {
  id: string
  type: NodeType
  name: string
  parentId: string | null
  childIds: string[]
  x: number
  y: number
  width: number
  height: number
  rotation: number
  cornerRadius: number
  fill: string
  stroke: string
  strokeWidth: number
  opacity: number
  visible: boolean
  locked: boolean
  text: string
  fontSize: number
  fontWeight: FontWeight
  textAlign: TextAlign
  textAutoResize?: string
  lineHeight: number | 'normal'
  fontFamily?: string
  clip?: boolean
  vectorPath?: {
    fills: { d: string; fillRule: 'nonzero' | 'evenodd'; fill?: string }[]
    strokes: { d: string; fillRule: 'nonzero' | 'evenodd'; fill?: string }[]
    transform?: string
  }
}

export interface EditorDocument {
  nodes: Record<string, SceneNode>
  rootIds: string[]
}

export interface Camera {
  x: number
  y: number
  zoom: number
}

export interface Point {
  x: number
  y: number
}

export type NodePatch = Partial<
  Omit<SceneNode, 'id' | 'type' | 'parentId' | 'childIds'>
>

export type AlignMode =
  | 'left'
  | 'center'
  | 'right'
  | 'top'
  | 'middle'
  | 'bottom'
  | 'distribute-h'
  | 'distribute-v'

export interface NodeClipboard {
  nodes: Record<string, SceneNode>
  rootIds: string[]
}
