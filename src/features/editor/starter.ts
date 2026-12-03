import { insertNode, makeNode } from './document'
import type { EditorDocument, SceneNode } from './types'

function add(
  doc: EditorDocument,
  type: SceneNode['type'],
  fields: Parameters<typeof makeNode>[2],
): EditorDocument {
  return insertNode(doc, makeNode(doc, type, fields))
}

export function createStarterDocument(): EditorDocument {
  let doc: EditorDocument = { nodes: {}, rootIds: [] }

  doc = add(doc, 'frame', {
    id: 'frame-desktop',
    name: 'Desktop',
    parentId: null,
    x: 0,
    y: 0,
    width: 960,
    height: 640,
  })
  doc = add(doc, 'rectangle', {
    id: 'nav',
    name: 'Navbar',
    parentId: 'frame-desktop',
    x: 0,
    y: 0,
    width: 960,
    height: 64,
    fill: '#f4f4f5',
    cornerRadius: 0,
  })
  doc = add(doc, 'text', {
    id: 'logo',
    name: 'Logo',
    parentId: 'nav',
    x: 24,
    y: 18,
    width: 180,
    height: 28,
    text: 'Northwind',
    fontSize: 18,
    fontWeight: 700,
    fill: '#18181b',
  })
  doc = add(doc, 'text', {
    id: 'menu',
    name: 'Menu',
    parentId: 'nav',
    x: 620,
    y: 20,
    width: 316,
    height: 24,
    text: 'Product    Pricing    Login',
    fontSize: 14,
    textAlign: 'right',
    fill: '#52525b',
  })
  doc = add(doc, 'text', {
    id: 'hero-title',
    name: 'Headline',
    parentId: 'frame-desktop',
    x: 48,
    y: 120,
    width: 460,
    height: 96,
    text: 'Design the flow\nbefore the pixels',
    fontSize: 40,
    fontWeight: 700,
    fill: '#18181b',
  })
  doc = add(doc, 'text', {
    id: 'hero-copy',
    name: 'Supporting copy',
    parentId: 'frame-desktop',
    x: 48,
    y: 228,
    width: 380,
    height: 48,
    text: 'A starter wireframe for a marketing page. Edit any layer from the panels.',
    fontSize: 16,
    fill: '#52525b',
  })
  doc = add(doc, 'rectangle', {
    id: 'cta',
    name: 'Primary button',
    parentId: 'frame-desktop',
    x: 48,
    y: 300,
    width: 148,
    height: 44,
    fill: '#18181b',
    cornerRadius: 8,
  })
  doc = add(doc, 'text', {
    id: 'cta-label',
    name: 'Button label',
    parentId: 'cta',
    x: 0,
    y: 12,
    width: 148,
    height: 22,
    text: 'Get started',
    fontSize: 14,
    fontWeight: 600,
    textAlign: 'center',
    fill: '#ffffff',
  })
  doc = add(doc, 'rectangle', {
    id: 'card-a',
    name: 'Card A',
    parentId: 'frame-desktop',
    x: 540,
    y: 140,
    width: 180,
    height: 220,
    fill: '#fafafa',
    stroke: '#e4e4e7',
    strokeWidth: 1,
    cornerRadius: 12,
  })
  doc = add(doc, 'text', {
    id: 'card-a-title',
    name: 'Card A title',
    parentId: 'card-a',
    x: 16,
    y: 20,
    width: 148,
    height: 48,
    text: 'Research',
    fontSize: 20,
    fontWeight: 600,
    fill: '#18181b',
  })
  doc = add(doc, 'rectangle', {
    id: 'card-b',
    name: 'Card B',
    parentId: 'frame-desktop',
    x: 740,
    y: 140,
    width: 180,
    height: 220,
    fill: '#fafafa',
    stroke: '#e4e4e7',
    strokeWidth: 1,
    cornerRadius: 12,
  })
  doc = add(doc, 'text', {
    id: 'card-b-title',
    name: 'Card B title',
    parentId: 'card-b',
    x: 16,
    y: 20,
    width: 148,
    height: 48,
    text: 'Prototype',
    fontSize: 20,
    fontWeight: 600,
    fill: '#18181b',
  })

  doc = add(doc, 'frame', {
    id: 'frame-mobile',
    name: 'Mobile',
    parentId: null,
    x: 1040,
    y: 0,
    width: 390,
    height: 760,
  })
  doc = add(doc, 'rectangle', {
    id: 'mobile-hero',
    name: 'Hero',
    parentId: 'frame-mobile',
    x: 20,
    y: 72,
    width: 350,
    height: 180,
    fill: '#f4f4f5',
    cornerRadius: 16,
  })
  doc = add(doc, 'text', {
    id: 'mobile-title',
    name: 'Mobile title',
    parentId: 'frame-mobile',
    x: 20,
    y: 276,
    width: 350,
    height: 72,
    text: 'Ship the wireframe first',
    fontSize: 28,
    fontWeight: 700,
    fill: '#18181b',
  })
  doc = add(doc, 'text', {
    id: 'mobile-copy',
    name: 'Mobile copy',
    parentId: 'frame-mobile',
    x: 20,
    y: 356,
    width: 350,
    height: 64,
    text: 'Frames, shapes, and text stay on this device.',
    fontSize: 16,
    fill: '#52525b',
  })
  doc = add(doc, 'rectangle', {
    id: 'mobile-cta',
    name: 'Mobile button',
    parentId: 'frame-mobile',
    x: 20,
    y: 440,
    width: 350,
    height: 48,
    fill: '#0d99ff',
    cornerRadius: 12,
  })
  doc = add(doc, 'text', {
    id: 'mobile-cta-label',
    name: 'Mobile button label',
    parentId: 'mobile-cta',
    x: 0,
    y: 14,
    width: 350,
    height: 22,
    text: 'Continue',
    fontSize: 15,
    fontWeight: 600,
    textAlign: 'center',
    fill: '#ffffff',
  })

  return doc
}
