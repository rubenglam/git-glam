import { useCallback, useState } from 'react'
import { FileText, X } from 'lucide-react'
import type { OpenFile } from '../hooks/use-file-tabs.ts'
import { ContextMenu } from './dialogs.tsx'
import { FileIcon } from './file-icon.tsx'
import { FileViewer } from './file-viewer.tsx'
import { ScrollableTabs } from './scrollable-tabs.tsx'

export function OpenFiles({ root, files, activeFile, onActivate, onClose, onCloseAll, onCloseOthers, onCloseToRight, onAsk }: {
  root: string
  files: OpenFile[]
  activeFile: OpenFile | undefined
  onActivate: (path: string) => void
  onClose: (path: string) => void
  onCloseAll: () => void
  onCloseOthers: (path: string) => void
  onCloseToRight: (path: string) => void
  onAsk?: (path: string) => void
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  if (!activeFile) return <div className="empty">
    <FileText size={28} aria-hidden="true"/>
    <p>Selecciona un archivo en el explorador para abrirlo.</p>
  </div>

  const menuIndex = menu ? files.findIndex(file => file.path === menu.path) : -1

  return <>
    <FileViewer root={root} path={activeFile.path} documentation={activeFile.documentation}
      tabs={<ScrollableTabs label="Archivos abiertos" scrollLabel="Desplazar pestañas de archivos" activeKey={`${root}:${activeFile.path}`}>
        {files.map(file => {
          const active = file.path === activeFile.path
          return <div key={file.path} className="open-file-tab" data-active={active}
            onContextMenu={event => {
              event.preventDefault()
              setMenu({ x: event.clientX, y: event.clientY, path: file.path })
            }}
            onKeyDown={event => {
              if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
              event.preventDefault()
              const { left, bottom } = event.currentTarget.getBoundingClientRect()
              setMenu({ x: left, y: bottom, path: file.path })
            }}>
            <button type="button" className="open-file-select" title={file.path} aria-label={file.path} aria-pressed={active} onClick={() => onActivate(file.path)}>
              <FileIcon path={file.path} size={15}/><span>{file.path.split('/').pop()}</span>
            </button>
            <button type="button" className="tool-button open-file-close" title="Cerrar pestaña" aria-label={`Cerrar ${file.path}`} onClick={() => onClose(file.path)}><X size={14}/></button>
          </div>
        })}
      </ScrollableTabs>}
      onAsk={onAsk && (() => onAsk(activeFile.path))}/>
    {menu && menuIndex >= 0 && <ContextMenu x={menu.x} y={menu.y} label="Acciones de las pestañas de archivos"
      className="file-tab-menu" onClose={closeMenu} items={[
        { label: 'Cerrar pestaña', run: () => onClose(menu.path) },
        { label: 'Cerrar las demás pestañas', disabled: files.length === 1, run: () => onCloseOthers(menu.path) },
        { label: 'Cerrar pestañas a la derecha', disabled: menuIndex === files.length - 1, run: () => onCloseToRight(menu.path) },
        null,
        { label: 'Cerrar todo', run: onCloseAll },
      ]}/>}
  </>
}
