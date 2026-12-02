import React, { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Bot, Code2, ExternalLink, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import hljs from 'highlight.js/lib/common'
import type { FilePreview } from '../types.ts'
import { FileIcon } from './file-icon.tsx'

const languages: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  py: 'python', rs: 'rust', cs: 'csharp', sh: 'bash', ps1: 'powershell',
  html: 'xml', htm: 'xml', svg: 'xml', md: 'markdown', yml: 'yaml',
  json: 'json', css: 'css', scss: 'scss', xml: 'xml', sql: 'sql',
  go: 'go', java: 'java', rb: 'ruby', php: 'php', c: 'c', h: 'c',
  cpp: 'cpp', hpp: 'cpp', yaml: 'yaml', toml: 'ini', ini: 'ini',
}
function languageFor(path: string) {
  const name = path.split('/').pop()?.toLowerCase() || ''
  if (name === 'dockerfile') return 'dockerfile'
  return languages[name.split('.').pop() || ''] || ''
}

export function FileViewer({ root, path, onClose, documentation = false, onAsk, closeLabel, tabs, floatingActions = Boolean(tabs) }: {
  root: string, path: string, onClose?: () => void, documentation?: boolean, onAsk?: () => void, closeLabel?: string, tabs?: ReactNode, floatingActions?: boolean
}) {
  const [openError, setOpenError] = useState<{ root: string, path: string, message: string } | null>(null)
  const [preview, setPreview] = useState<{ root: string, path: string, file?: FilePreview, error?: string }>()
  const result = preview?.root === root && preview.path === path ? preview : undefined
  useEffect(() => {
    let cancelled = false
    setPreview(undefined)
    setOpenError(null)
    window.gitGraph.previewFile(root, path).then(file => { if (!cancelled) setPreview({ root, path, file }) })
      .catch(error => { if (!cancelled) setPreview({ root, path, error: error.message || String(error) }) })
    return () => { cancelled = true }
  }, [root, path])
  const { content, truncated } = result?.file ?? {}
  const renderDocumentation = documentation && !truncated
  const language = languageFor(path)
  const highlighted = useMemo(() => {
    if (content === undefined || documentation || truncated || !language || !hljs.getLanguage(language) || content.length > 200_000) return null
    return hljs.highlight(content, { language, ignoreIllegals: true }).value
  }, [content, documentation, truncated, language])
  const lineNumbers = useMemo(() => {
    if (content === undefined || renderDocumentation) return ''
    const count = content.split('\n').length
    return Array.from({ length: count }, (_, index) => index + 1).join('\n')
  }, [content, renderDocumentation])
  const openExternal = (action: string) => {
    setOpenError(null)
    window.gitGraph.fileAction(root, path, action).catch(error => setOpenError({ root, path, message: error.message || String(error) }))
  }
  const actions = <>
      {documentation && onAsk && <button className="documentation-ask" onClick={onAsk}><Bot size={15}/> Preguntar a la IA</button>}
      <button className="tool-button" title="Abrir en Visual Studio Code" aria-label="Abrir en Visual Studio Code" onClick={() => openExternal('vscode')}><Code2 size={17}/></button>
      <button className="tool-button" title="Abrir con la aplicación predeterminada" aria-label="Abrir con la aplicación predeterminada" onClick={() => openExternal('open')}><ExternalLink size={16}/></button>
      {onClose && <button className="tool-button" title={closeLabel ?? "Volver al gráfico"} aria-label={closeLabel ?? "Cerrar archivo y volver al gráfico"} onClick={onClose}><X size={18}/></button>}
  </>
  return <div className={floatingActions ? 'file-viewer file-viewer-floating-actions' : 'file-viewer'}>
    <div className={tabs ? 'file-viewer-header file-viewer-header-tabs' : 'file-viewer-header'}>
      {tabs ?? <><FileIcon path={path}/><strong title={path}>{path}</strong></>}
      {!floatingActions && actions}
    </div>
    {openError?.root === root && openError.path === path && <div className="file-viewer-error" role="alert">{openError.message}<button className="tool-button" aria-label="Cerrar error" onClick={() => setOpenError(null)}><X size={15}/></button></div>}
    {truncated && <div className="file-preview-notice">
      <span role="status">Vista previa parcial. Se muestra el inicio del archivo.</span>
      <button type="button" className="file-preview-open" title="Abrir con la aplicación predeterminada" onClick={() => openExternal('open')}><ExternalLink size={14} aria-hidden="true"/> Abrir archivo completo</button>
    </div>}
    {result?.error ? <p className="file-preview-message">{result.error}</p> : content === undefined ? <p className="file-preview-message">Cargando…</p> : renderDocumentation ? <div className="documentation-content" tabIndex={0} aria-label={'Contenido de ' + path}>{/\.mdx?$/i.test(path) ? <div className="forge-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ img: () => null }}>{content}</ReactMarkdown></div> : <pre>{content}</pre>}</div> : <div className="code-viewer" tabIndex={0} aria-label={'Contenido de ' + path}>
      <pre className="code-line-numbers" aria-hidden="true">{lineNumbers}</pre>
      <pre className="code-content"><code>{highlighted === null ? content : <span dangerouslySetInnerHTML={{ __html: highlighted }}/>}</code></pre>
    </div>}
    {floatingActions && <div className="file-viewer-actions" role="group" aria-label="Acciones del archivo">{actions}</div>}
  </div>
}
