import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Bold, Code, Heading, Italic, Link, List, ListOrdered, Quote, SquareCode } from 'lucide-react'
import { ForgeMarkdown } from './issues.tsx'

type Selection = { start: number; end: number }
type Edit = { text: string; selection: Selection }

/** Wraps the selection (or a placeholder) with inline markers, or unwraps it if already wrapped. */
export function wrapSelection(value: string, { start, end }: Selection, before: string, after = before, placeholder = 'texto'): Edit {
  const selected = value.slice(start, end)
  if (value.slice(start - before.length, start) === before && value.slice(end, end + after.length) === after) {
    return { text: value.slice(0, start - before.length) + selected + value.slice(end + after.length), selection: { start: start - before.length, end: end - before.length } }
  }
  const inner = selected || placeholder
  return { text: value.slice(0, start) + before + inner + after + value.slice(end), selection: { start: start + before.length, end: start + before.length + inner.length } }
}

/** Adds a prefix to every selected line, or removes it when all lines already have it. */
export function prefixLines(value: string, { start, end }: Selection, prefix: (index: number) => string, pattern: RegExp): Edit {
  const from = value.lastIndexOf('\n', start - 1) + 1
  const lineEnd = value.indexOf('\n', end > start && value[end - 1] === '\n' ? end - 1 : end)
  const to = lineEnd === -1 ? value.length : lineEnd
  const lines = value.slice(from, to).split('\n')
  const remove = lines.every(line => pattern.test(line))
  const next = lines.map((line, index) => remove ? line.replace(pattern, '') : prefix(index) + line).join('\n')
  return { text: value.slice(0, from) + next + value.slice(to), selection: { start: from, end: from + next.length } }
}

const tools: { id: string; label: string; key?: string; icon: typeof Bold; apply: (value: string, selection: Selection) => Edit }[] = [
  { id: 'heading', label: 'Encabezado', icon: Heading, apply: (v, s) => prefixLines(v, s, () => '## ', /^#{1,6} /) },
  { id: 'bold', label: 'Negrita', key: 'b', icon: Bold, apply: (v, s) => wrapSelection(v, s, '**') },
  { id: 'italic', label: 'Cursiva', key: 'i', icon: Italic, apply: (v, s) => wrapSelection(v, s, '_') },
  { id: 'code', label: 'Código', key: 'e', icon: Code, apply: (v, s) => wrapSelection(v, s, '`', '`', 'código') },
  { id: 'block', label: 'Bloque de código', icon: SquareCode, apply: (v, s) => wrapSelection(v, s, '```\n', '\n```', 'código') },
  { id: 'link', label: 'Enlace', key: 'k', icon: Link, apply: (v, s) => wrapSelection(v, s, '[', '](https://)', 'enlace') },
  { id: 'quote', label: 'Cita', icon: Quote, apply: (v, s) => prefixLines(v, s, () => '> ', /^> /) },
  { id: 'list', label: 'Lista', icon: List, apply: (v, s) => prefixLines(v, s, () => '- ', /^[-*] /) },
  { id: 'ordered', label: 'Lista numerada', icon: ListOrdered, apply: (v, s) => prefixLines(v, s, i => `${i + 1}. `, /^\d+\. /) },
]

/** Textarea with a Markdown toolbar, shortcuts and a rendered preview tab. */
export function MarkdownEditor({ label, value, onChange, disabled, maxLength, placeholder, rows = 10, footer }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; maxLength?: number; placeholder?: string; rows?: number; footer?: ReactNode
}) {
  const [preview, setPreview] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<Selection | null>(null)

  // Restore the caret after React re-renders the textarea with the formatted text.
  useLayoutEffect(() => {
    if (!pending.current || !area.current) return
    area.current.focus()
    area.current.setSelectionRange(pending.current.start, pending.current.end)
    pending.current = null
  })

  function apply(tool: (typeof tools)[number]) {
    const element = area.current
    if (!element || disabled) return
    const edit = tool.apply(value, { start: element.selectionStart, end: element.selectionEnd })
    if (maxLength && edit.text.length > maxLength) return
    pending.current = edit.selection
    onChange(edit.text)
  }

  function shortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
    const tool = tools.find(item => item.key === event.key.toLowerCase())
    if (tool) { event.preventDefault(); apply(tool) }
  }

  return <div className="markdown-editor">
    <div className="markdown-editor-head">
      <span className="markdown-editor-label">{label}</span>
      <div className="markdown-editor-tabs" role="group" aria-label={`Modo de ${label}`}>
        <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Escribir</button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Vista previa</button>
      </div>
    </div>
    <div className="markdown-editor-box">
      {!preview && <div className="markdown-editor-toolbar" role="toolbar" aria-label="Formato">
        {tools.map(tool => <button key={tool.id} type="button" className="tool-button" disabled={disabled} title={tool.key ? `${tool.label} (Ctrl+${tool.key.toUpperCase()})` : tool.label} aria-label={tool.label} onMouseDown={event => event.preventDefault()} onClick={() => apply(tool)}><tool.icon size={14}/></button>)}
      </div>}
      {preview
        ? <div className="markdown-editor-preview" aria-label={`Vista previa de ${label}`}>{value.trim() ? <ForgeMarkdown text={value}/> : <p className="markdown-editor-empty">Nada que previsualizar.</p>}</div>
        : <textarea ref={area} aria-label={label} value={value} rows={rows} maxLength={maxLength} disabled={disabled} required placeholder={placeholder} onKeyDown={shortcut} onChange={event => onChange(event.target.value)}/>}
    </div>
    <div className="markdown-editor-foot"><span>Admite Markdown</span>{footer}</div>
  </div>
}
