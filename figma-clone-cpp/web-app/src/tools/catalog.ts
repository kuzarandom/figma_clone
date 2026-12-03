export type ToolId =
  | 'move'
  | 'hand'
  | 'scale'
  | 'frame'
  | 'section'
  | 'slice'
  | 'rectangle'
  | 'line'
  | 'arrow'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'image'
  | 'pen'
  | 'pencil'
  | 'text'
  | 'comment'
  | 'annotation'
  | 'measurement'

export interface ToolItem {
  id: ToolId
  label: string
  shortcut: string
}

export interface ToolGroup {
  id: string
  label: string
  tools: ToolItem[]
}

export const toolGroups: ToolGroup[] = [
  {
    id: 'move',
    label: 'Move',
    tools: [
      { id: 'move', label: 'Move', shortcut: 'V' },
      { id: 'hand', label: 'Hand', shortcut: 'H' },
      { id: 'scale', label: 'Scale', shortcut: 'K' },
    ],
  },
  {
    id: 'region',
    label: 'Region',
    tools: [
      { id: 'frame', label: 'Frame', shortcut: 'F' },
      { id: 'section', label: 'Section', shortcut: '⇧S' },
      { id: 'slice', label: 'Slice', shortcut: 'S' },
    ],
  },
  {
    id: 'shape',
    label: 'Shape',
    tools: [
      { id: 'rectangle', label: 'Rectangle', shortcut: 'R' },
      { id: 'line', label: 'Line', shortcut: 'L' },
      { id: 'arrow', label: 'Arrow', shortcut: '⇧L' },
      { id: 'ellipse', label: 'Ellipse', shortcut: 'O' },
      { id: 'polygon', label: 'Polygon', shortcut: '' },
      { id: 'star', label: 'Star', shortcut: '' },
      { id: 'image', label: 'Image/video', shortcut: '' },
    ],
  },
  {
    id: 'creation',
    label: 'Creation',
    tools: [
      { id: 'pen', label: 'Pen', shortcut: 'P' },
      { id: 'pencil', label: 'Pencil', shortcut: '⇧P' },
    ],
  },
  {
    id: 'text',
    label: 'Text',
    tools: [{ id: 'text', label: 'Text', shortcut: 'T' }],
  },
  {
    id: 'comment',
    label: 'Comment',
    tools: [
      { id: 'comment', label: 'Comment', shortcut: 'C' },
      { id: 'annotation', label: 'Annotation', shortcut: '⇧T' },
      { id: 'measurement', label: 'Measurement', shortcut: '⇧M' },
    ],
  },
]

export const actionItems = [
  { id: 'generate', label: 'Generate design' },
  { id: 'image', label: 'Create image' },
  { id: 'replace', label: 'Replace content' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'widgets', label: 'Widgets' },
] as const

export type ActionId = (typeof actionItems)[number]['id']

export function shortcutToTool(key: string, shift: boolean): ToolId | null {
  if (shift && key === 's') return 'section'
  if (shift && key === 'l') return 'arrow'
  if (shift && key === 'p') return 'pencil'
  if (shift && key === 't') return 'annotation'
  if (shift && key === 'm') return 'measurement'
  if (key === 'v') return 'move'
  if (key === 'h') return 'hand'
  if (key === 'k') return 'scale'
  if (key === 'f') return 'frame'
  if (key === 's') return 'slice'
  if (key === 'r') return 'rectangle'
  if (key === 'l') return 'line'
  if (key === 'o') return 'ellipse'
  if (key === 'p') return 'pen'
  if (key === 't') return 'text'
  if (key === 'c') return 'comment'
  return null
}
