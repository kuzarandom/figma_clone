declare module 'fig-kiwi' {
  export class FigmaArchiveParser {
    static parseArchive(data: Uint8Array): { files: Uint8Array[] }
  }
  export function readHTMLMessage(html: string): {
    message: {
      nodeChanges?: FigClipboardNode[]
    }
  }
  export function writeHTMLMessage(data: {
    meta: { fileKey: string; pasteID: number; dataType: 'scene' }
    schema: unknown
    message: { nodeChanges: unknown[] }
  }): string
}

declare module 'pako' {
  export function inflateRaw(data: Uint8Array): Uint8Array
}

interface FigClipboardNode {
  guid?: { sessionID: number; localID: number }
  phase?: string
  parentIndex?: { guid?: { sessionID: number; localID: number }; position?: string }
  type?: string
  name?: string
  visible?: boolean
  locked?: boolean
  opacity?: number
  size?: { x: number; y: number }
  transform?: {
    m00: number
    m01: number
    m02: number
    m10: number
    m11: number
    m12: number
  }
  cornerRadius?: number
  rectangleTopLeftCornerRadius?: number
  rectangleCornerRadii?: number[]
  strokeWeight?: number
  fillPaints?: FigClipboardPaint[]
  strokePaints?: FigClipboardPaint[]
  backgroundPaints?: FigClipboardPaint[]
  backgroundColor?: { r: number; g: number; b: number; a: number }
  fontSize?: number
  fontWeight?: number
  fontName?: { style?: string }
  textAlignHorizontal?: string
  textData?: { characters?: string; fontMetaData?: { fontWeight?: number }[] }
}

interface FigClipboardPaint {
  type?: string
  color?: { r: number; g: number; b: number; a: number }
  opacity?: number
  visible?: boolean
  stops?: { color?: { r: number; g: number; b: number; a: number } }[]
}
