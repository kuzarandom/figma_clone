import { useEffect, useRef, useState } from 'react'
import { actionItems, shortcutToTool, toolGroups } from '../tools/catalog'
import type { ActionId, ToolId } from '../tools/catalog'
import { ToolIcon } from './ToolIcon'

interface CreationToolbarProps {
  tool: ToolId
  ready: boolean
  onTool: (tool: ToolId) => void
  onAction: (action: ActionId) => void
}

export function CreationToolbar({ tool, ready, onTool, onAction }: CreationToolbarProps) {
  const [open, setOpen] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<Partial<Record<string, ToolId>>>({})

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!barRef.current?.contains(event.target as Node)) setOpen(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(null)
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const next = shortcutToTool(event.key.toLowerCase(), event.shiftKey)
      if (!next) return
      event.preventDefault()
      onTool(next)
      setOpen(null)
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [onTool])

  const choose = (id: ToolId) => {
    if (!ready) return
    onTool(id)
    setOpen(null)
  }

  const runAction = (id: ActionId) => {
    setOpen(null)
    if (!ready) return
    if (id === 'plugins' || id === 'widgets' || id === 'replace') {
      setToast(id === 'replace' ? 'Replace content ยังไม่ต่อ' : 'ยังไม่มีปลั๊กอินในโปรเจกต์นี้')
      window.setTimeout(() => setToast(null), 1800)
      return
    }
    onAction(id)
  }

  return (
    <div className="creation-wrap" ref={barRef}>
      <div className="creation-bar" role="toolbar" aria-label="เครื่องมือสร้าง">
        {toolGroups.map((group) => {
          const shown = picked[group.id] ?? group.tools[0].id
          const active = group.tools.some((item) => item.id === tool)
          const icon = active ? tool : shown
          return (
            <div className="tool-slot" key={group.id}>
              <button
                type="button"
                className={active ? 'tool-main on' : 'tool-main'}
                aria-pressed={active}
                aria-label={group.label}
                disabled={!ready}
                onClick={() => {
                  setPicked((prev) => ({ ...prev, [group.id]: icon }))
                  choose(icon)
                }}
              >
                <ToolIcon name={icon} />
              </button>
              <button
                type="button"
                className="tool-chevron"
                aria-label={`${group.label} menu`}
                aria-expanded={open === group.id}
                disabled={!ready}
                onClick={() => setOpen((value) => (value === group.id ? null : group.id))}
              >
                <Caret />
              </button>
              {open === group.id && (
                <div className="tool-menu" role="menu" aria-label={group.label}>
                  <p>{group.label}</p>
                  {group.tools.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={tool === item.id}
                      className={tool === item.id ? 'menu-item on' : 'menu-item'}
                      onClick={() => {
                        setPicked((prev) => ({ ...prev, [group.id]: item.id }))
                        choose(item.id)
                      }}
                    >
                      <ToolIcon name={item.id} />
                      <span>{item.label}</span>
                      <kbd>{item.shortcut}</kbd>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <button
          type="button"
          className={tool === 'pencil' ? 'tool-main on' : 'tool-main'}
          aria-pressed={tool === 'pencil'}
          aria-label="Draw"
          disabled={!ready}
          onClick={() => choose('pencil')}
        >
          <BlobIcon />
        </button>
        <div className="tool-slot">
          <button
            type="button"
            className={open === 'actions' ? 'tool-main on' : 'tool-main'}
            aria-label="Actions"
            aria-expanded={open === 'actions'}
            disabled={!ready}
            onClick={() => setOpen((value) => (value === 'actions' ? null : 'actions'))}
          >
            <ToolIcon name="actions" />
          </button>
          {open === 'actions' && (
            <div className="tool-menu" role="menu" aria-label="Actions">
              <p>Actions</p>
              {actionItems.map((item) => (
                <button key={item.id} type="button" role="menuitem" className="menu-item" onClick={() => runAction(item.id)}>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {toast && <p className="tool-toast">{toast}</p>}
    </div>
  )
}

function Caret() {
  return (
    <svg viewBox="0 0 8 8" aria-hidden="true">
      <path d="M1.4 2.8 4 5.2 6.6 2.8" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

function BlobIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M8 2.4c2.6 0 4.8 1.6 4.8 4.2 0 1.6-.8 2.6-1.6 3.4-.7.7-1.2 1.4-1.2 2.4H6c0-1-.5-1.7-1.2-2.4C4 9.2 3.2 8.2 3.2 6.6 3.2 4 5.4 2.4 8 2.4Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  )
}
