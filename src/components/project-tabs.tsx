import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Folder, FolderOpen, LoaderCircle, Plus, Search, Star, X } from 'lucide-react'
import { moveProjectTab } from '../lib/project-order.ts'
import { ProjectIcon, PROJECT_COLORS, projectName, colorClasses } from './project-icons.tsx'
import { useStoredState } from '../hooks/use-stored-state.ts'

const TAB_COLORS = PROJECT_COLORS

export function statusText(status) {
  const parts: string[] = []
  if (status.dirty) parts.push(status.dirty + ' cambios sin confirmar')
  if (status.ahead) parts.push(status.ahead + ' commits por enviar')
  if (status.behind) parts.push(status.behind + ' commits por recibir')
  return parts.length ? '\n' + parts.join(' · ') : ''
}


export function ProjectTabs({ onTop = false, onSaveAppearance, onHideFolder, onMoveTab, groupTabs, showUngroupedLabel, tabLabelWidth, folders, statuses, projects: visibleProjects, savedProjects, activeProject, defaultProject, showProjects, loadingProject, refreshingProject, busy, onProjects, onOpen, onAdd, onReorder, onReorderFolders, onClose }) {
  const allProjects = onTop ? visibleProjects : savedProjects
  const dragging = useRef<any>(null)
  const switcherRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const addMenuRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })
  const [open, setOpen] = useState(false)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [addMenuAlign, setAddMenuAlign] = useState('right')
  const [addMenuQuery, setAddMenuQuery] = useState('')
  const [addMenuSearchOpen, setAddMenuSearchOpen] = useState(false)
  useEffect(() => {
    if (!addMenuOpen) return
    const close = (event: PointerEvent) => { if (!addMenuRef.current?.contains(event.target as Node)) setAddMenuOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [addMenuOpen])
  const [collapsed, setCollapsed] = useStoredState('gitgraph.collapsedGroups', []), [colors, setColors] = useStoredState('gitgraph.tabColors', {}), [colorMenu, setColorMenu] = useState<any>(null)
  function closeSwitcher(restoreFocus = false) {
    setOpen(false)
    setAddMenuOpen(false)
    setColorMenu(null)
    if (restoreFocus) triggerRef.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const selected = panel?.querySelector<HTMLButtonElement>('.projects-tab.active:not(:disabled)')
    const first = selected || panel?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    first?.focus()
    const close = (event: PointerEvent) => {
      if (!switcherRef.current?.contains(event.target as Node)) closeSwitcher()
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const grouped = groupTabs && folders.length > 0
  const tabGroups = useMemo(() => {
    if (!grouped) return [{ key: 'all', label: null, items: allProjects.map((project, index) => ({ project, index })) }]
    const defs = [...folders.map(folder => ({ key: 'f:' + folder.id, label: folder.name, projects: allProjects.filter(project => project.folderId === folder.id) })), { key: 'f:none', label: showUngroupedLabel ? 'Sin carpeta' : null, projects: allProjects.filter(project => !project.folderId || !folders.some(folder => folder.id === project.folderId)) }]
    let index = 0
    return defs.filter(def => def.projects.length).map(def => ({ key: def.key, label: def.label, items: def.projects.map(project => ({ project, index: index++ })) }))
  }, [allProjects, folders, grouped, showUngroupedLabel])
  const projects = useMemo(() => tabGroups.flatMap(group => group.items.map(item => item.project)), [tabGroups])
  useEffect(() => {
    const list = listRef.current
    if (!onTop || !list) return
    const update = () => setOverflow({
      left: list.scrollLeft > 1,
      right: list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
    })
    const onWheel = (event: WheelEvent) => {
      if (list.scrollWidth <= list.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      event.preventDefault()
      list.scrollLeft += event.deltaY
    }
    update()
    list.addEventListener('wheel', onWheel, { passive: false })
    list.addEventListener('scroll', update)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(list)
    list.querySelectorAll('.tab-group:not(.plain), .plain > .projects-tab').forEach(item => observer?.observe(item))
    return () => {
      observer?.disconnect()
      list.removeEventListener('wheel', onWheel)
      list.removeEventListener('scroll', update)
    }
  }, [onTop, tabGroups, collapsed])
  useEffect(() => {
    if (!onTop || showProjects) return
    listRef.current?.querySelector('.projects-tab.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [onTop, activeProject, showProjects, tabGroups, collapsed])
  const scrollTabs = (direction: number) => {
    const list = listRef.current
    list?.scrollBy({ left: direction * Math.max(160, list.clientWidth * .6), behavior: 'smooth' })
  }
  const availableProjects = onTop ? savedProjects.filter(project => !visibleProjects.some(open => open.path === project.path)) : []
  const toggleGroup = id => setCollapsed(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id])
  const setColor = (key, color) => {
    if (!key.startsWith('f:')) { setColorMenu(null); setColors(old => { if (!(key in old)) return old; const next = { ...old }; delete next[key]; return next }); onSaveAppearance(key, { color: color || null }).catch(() => {}); return }
    setColors(old => { const next = { ...old }; if (color) next[key] = color; else delete next[key]; return next }); setColorMenu(null) }
  useEffect(() => {
    const onKey = event => {
      if (busy || !event.ctrlKey || event.altKey || event.metaKey || !projects.length) return
      let target: { path: string } | null | undefined = null
      if (/^[1-9]$/.test(event.key)) target = event.key === '9' ? projects[projects.length - 1] : projects[Number(event.key) - 1]
      else if (event.key === 'Tab' || event.key === 'PageDown' || event.key === 'PageUp') {
        const backwards = event.key === 'PageUp' || (event.key === 'Tab' && event.shiftKey), current = showProjects ? -1 : projects.findIndex(project => project.path === activeProject)
        target = projects[current < 0 ? (backwards ? projects.length - 1 : 0) : (current + (backwards ? -1 : 1) + projects.length) % projects.length]
      }
      if (!target) return
      event.preventDefault(); closeSwitcher(open); onOpen(target.path)
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [projects, activeProject, showProjects, busy, onOpen, open])
  useEffect(() => {
    if (!colorMenu) return
    const close = event => { if (event.type === 'keydown' && event.key !== 'Escape') return; setColorMenu(null) }
    window.addEventListener('pointerdown', close); window.addEventListener('keydown', close); window.addEventListener('blur', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); window.removeEventListener('blur', close) }
  }, [colorMenu])
  const openColorMenu = (event, key) => {
    event.preventDefault()
    setColorMenu({ key, x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 115) })
  }
  const [dragPath, setDragPath] = useState<any>(null), [target, setTarget] = useState<any>(null), [tabGroupTarget, setTabGroupTarget] = useState<any>(null)
  const folderOf = key => key === 'f:none' ? null : key.slice(2)
  const folderDragRef = useRef<any>(null), [folderDrag, setFolderDrag] = useState<any>(null), [folderTarget, setFolderTarget] = useState<any>(null)
  function clearFolderDrag() { folderDragRef.current = null; setFolderDrag(null); setFolderTarget(null) }
  function clearDrag() { dragging.current = null; setDragPath(null); setTarget(null); setTabGroupTarget(null) }
  const openProject = path => { closeSwitcher(true); onOpen(path) }
  const toggleSwitcher = () => { if (open) closeSwitcher(); else setOpen(true) }
  const isAfterMidpoint = (event: React.DragEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return onTop ? event.clientX >= rect.left + rect.width / 2 : event.clientY >= rect.top + rect.height / 2
  }
  const onEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !(open || colorMenu || addMenuOpen)) return
    event.preventDefault()
    event.stopPropagation()
    if (colorMenu) setColorMenu(null)
    else if (addMenuOpen) { setAddMenuOpen(false); addButtonRef.current?.focus() }
    else closeSwitcher(true)
  }
  const libraryButton = <button className={'projects-tab '+(showProjects ? 'active' : '')} aria-current={showProjects ? 'page' : undefined} onClick={() => { closeSwitcher(true); onProjects() }}><FolderOpen size={15}/>{onTop ? 'Proyectos' : 'Todos los proyectos'}</button>
  const addNewProject = () => { closeSwitcher(true); onAdd() }
  const addButton = onTop ? <div className="add-project-wrap" ref={addMenuRef}>
      <button ref={addButtonRef} className="tool-button add-project-tab" title="Añadir proyecto" aria-label="Añadir proyecto" aria-haspopup="menu" aria-expanded={addMenuOpen} disabled={busy} onClick={() => {
        const rect = addButtonRef.current?.getBoundingClientRect()
        setAddMenuAlign(rect && window.innerWidth - rect.left >= 230 ? 'left' : 'right')
        setAddMenuQuery(''); setAddMenuSearchOpen(false); setAddMenuOpen(value => !value)
      }}><Plus size={16}/></button>
      {addMenuOpen && <div className={'add-project-menu align-' + addMenuAlign} role="menu" aria-label="Añadir proyecto">
        {availableProjects.length > 0 && <><div className="add-project-heading"><span>Proyectos guardados</span><button className="add-project-search-toggle" type="button" aria-label={addMenuSearchOpen ? "Cerrar búsqueda" : "Buscar proyecto"} aria-expanded={addMenuSearchOpen} onClick={() => { setAddMenuSearchOpen(value => !value); setAddMenuQuery('') }}><Search size={14}/></button></div>{addMenuSearchOpen && <input className="add-project-search" type="search" placeholder="Buscar proyecto…" aria-label="Buscar proyecto" value={addMenuQuery} onChange={event => setAddMenuQuery(event.target.value)} autoFocus/>}<div className="add-project-list">{availableProjects.filter(project => projectName(project).toLocaleLowerCase().includes(addMenuQuery.trim().toLocaleLowerCase())).map(project => { const groupKey = grouped ? (folders.some(folder => folder.id === project.folderId) ? 'f:' + project.folderId : 'f:none') : 'all', color = project.color || colors[project.path] || colors[groupKey]; return <button key={project.path} role="menuitem" className={'add-project-item ' + (color ? (project.color ? colorClasses(project) : 'colored ') : '')} style={color ? { '--tab-color': color } as React.CSSProperties : undefined} onClick={() => openProject(project.path)}><ProjectIcon project={project}/><span>{projectName(project)}</span></button> })}{!availableProjects.some(project => projectName(project).toLocaleLowerCase().includes(addMenuQuery.trim().toLocaleLowerCase())) && <div className="add-project-empty">No hay coincidencias</div>}</div></>}
        <button className="add-project-new" role="menuitem" onClick={addNewProject}><FolderOpen size={15}/><span>Abrir un proyecto nuevo</span></button>
      </div>}
    </div> : <button type="button" className="tool-button add-project-tab" title="Añadir proyecto" aria-label="Añadir proyecto" disabled={busy} onClick={addNewProject}><Plus size={16}/></button>
  const list = allProjects.length > 0 && <div className={onTop ? 'project-tabs-list' : 'project-switcher-list'} ref={listRef}>{tabGroups.map(group => { const isCollapsed = group.label !== null && collapsed.includes(group.key), groupColor = colors[group.key]; return <div key={group.key} className={'tab-group'+(group.label === null ? ' plain' : '')+(folderTarget?.key === group.key ? ' drop-' + folderTarget.side : '')+(isCollapsed ? ' collapsed' : '')+(tabGroupTarget === group.key ? ' drop-tab' : '')} style={groupColor ? { '--group-color': groupColor } as React.CSSProperties : undefined} role="group" aria-label={group.label === null ? undefined : 'Carpeta ' + group.label} onDragOver={event => {
      if (dragging.current && grouped) { const source = projects.find(item => item.path === dragging.current), sameGroup = source && group.items.some(item => item.project.path === source.path); if (!sameGroup) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setTabGroupTarget(group.key) } return }
      if (!folderDragRef.current || folderDragRef.current === group.key) return
      event.preventDefault(); event.dataTransfer.dropEffect = 'move'
      const side = group.key === 'f:none' || isAfterMidpoint(event) ? 'after' : 'before'
      setFolderTarget(previous => previous?.key === group.key && previous.side === side ? previous : { key: group.key, side })
    }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTabGroupTarget(previous => previous === group.key ? null : previous); if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFolderTarget(previous => previous?.key === group.key ? null : previous) }} onDrop={event => {
      if (dragging.current && grouped) { event.preventDefault(); const path = dragging.current; clearDrag(); if (!group.items.some(item => item.project.path === path)) onMoveTab(path, folderOf(group.key), null); return }
      if (!folderDragRef.current || folderDragRef.current === group.key) return
      event.preventDefault()
      const none = group.key === 'f:none'
      const side = none || isAfterMidpoint(event) ? 'after' : 'before', targetKey = none ? 'f:' + folders[folders.length - 1]?.id : group.key
      const next = moveProjectTab(folders.map(folder => ({ path: 'f:' + folder.id, folder })), folderDragRef.current, targetKey, side).map(item => item.folder)
      onReorderFolders(next); clearFolderDrag()
    }}>{group.label !== null && <button className={'tab-group-label'+(group.key !== 'f:none' && folderDrag === group.key ? ' dragging' : '')} aria-expanded={!isCollapsed} title={(isCollapsed ? 'Expandir' : 'Contraer') + ' «' + group.label + '»\nClic derecho para elegir un color' + (group.key !== 'f:none' ? '\nArrastra para reordenar' : '')} onClick={() => toggleGroup(group.key)} onContextMenu={event => openColorMenu(event, group.key)} draggable={!busy && group.key !== 'f:none'} onDragStart={event => {
      folderDragRef.current = group.key; setFolderDrag(group.key); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', group.key)
    }} onDragEnd={clearFolderDrag}>{isCollapsed ? <ChevronRight size={12}/> : <ChevronDown size={12}/>}<Folder size={12}/><span>{group.label}</span>{isCollapsed && <em>{group.items.length}</em>}</button>}{onTop && group.label !== null && group.key !== 'f:none' && <button className="tab-group-hide" title="Ocultar carpeta (los proyectos siguen en Proyectos)" aria-label={'Ocultar carpeta ' + group.label} disabled={busy} onClick={() => onHideFolder(folderOf(group.key))}><X size={11}/></button>}{onTop && group.label !== null && !isCollapsed && <span className="tab-group-sep" aria-hidden="true"/>}{group.items.filter(({ project }) => !isCollapsed || (!showProjects && project.path === activeProject)).map(({ project, index }) => { const color = project.color || colors[project.path] || colors[group.key], status = statuses[project.path]; return <button key={project.path} style={color ? { '--tab-color': color } as React.CSSProperties : undefined} onContextMenu={event => openColorMenu(event, project.path)} data-project-path={project.path} className={'projects-tab '+(color ? (project.color ? colorClasses(project) : 'colored ') : '')+(status?.dirty > 0 ? 'has-dirty ' : '')+(status?.ahead > 0 ? 'has-ahead ' : '')+(status?.behind > 0 ? 'has-behind ' : '')+(!showProjects && activeProject === project.path ? 'active ' : '')+(dragPath === project.path ? 'dragging ' : '')+(target?.path === project.path ? `drop-${target.side}` : '')} aria-current={!showProjects && activeProject === project.path ? 'page' : undefined} aria-describedby="project-tabs-help" title={project.path + '\nArrastra para reordenar' + (status ? statusText(status) : '')} disabled={busy} draggable={!busy} onClick={() => openProject(project.path)} onAuxClick={event => { if (onTop && event.button === 1) { event.preventDefault(); onClose(project.path) } }} onDragStart={event => {
      dragging.current = project.path; setDragPath(project.path); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', project.path)
    }} onDragOver={event => {
      if (!dragging.current || dragging.current === project.path) return
      event.preventDefault(); event.dataTransfer.dropEffect = 'move'
      const side = isAfterMidpoint(event) ? 'after' : 'before'
      setTarget(previous => previous?.path === project.path && previous.side === side ? previous : { path: project.path, side })
    }} onDragLeave={() => {
      setTarget(previous => previous?.path === project.path ? null : previous)
    }} onDrop={event => {
      if (!dragging.current || dragging.current === project.path) return
      event.preventDefault(); event.stopPropagation()
      const side = isAfterMidpoint(event) ? 'after' : 'before', path = dragging.current
      const crossFolder = grouped && !group.items.some(item => item.project.path === path)
      clearDrag()
      if (crossFolder) onMoveTab(path, folderOf(group.key), project.path, side)
      else onReorder(moveProjectTab(projects, path, project.path, side))
    }} onDragEnd={clearDrag} onKeyDown={event => {
      if (onTop && event.key === 'Delete' && !busy) { event.preventDefault(); onClose(project.path); return }
      if (!event.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
      const offset = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1
      const other = projects[index + offset]
      if (!other) return
      event.preventDefault(); onReorder(moveProjectTab(projects, project.path, other.path, offset < 0 ? 'before' : 'after'), project.path)
    }}>{loadingProject === project.path || refreshingProject === project.path ? <LoaderCircle className="spin" size={15} role="img" aria-label={loadingProject === project.path ? 'Cargando proyecto' : 'Actualizando proyecto'}/> : <ProjectIcon project={project}/>}<span>{projectName(project)}</span>{defaultProject === project.path && <Star className="default-star" size={12} fill="currentColor"/>}{status?.dirty > 0 && <i className="tab-dirty" role="img" aria-label={status.dirty + ' cambios sin confirmar'}/>}{status?.ahead > 0 && <b className="tab-sync" aria-label={status.ahead + ' commits por enviar'}>↑{status.ahead}</b>}{status?.behind > 0 && <b className="tab-sync" aria-label={status.behind + ' commits por recibir'}>↓{status.behind}</b>}{onTop && <span className="tab-close" aria-hidden="true" title="Ocultar pestaña (Supr)" onClick={event => { event.stopPropagation(); if (!busy) onClose(project.path) }}><X size={12}/></span>}</button> })}</div> })}</div>
  const colorPicker = colorMenu && <div className="tab-color-menu" role="menu" aria-label="Color" style={{ left: colorMenu.x, top: colorMenu.y }} onPointerDown={event => event.stopPropagation()}>{TAB_COLORS.map(color => <button key={color} role="menuitem" aria-label={'Color ' + color} className={(allProjects.find(project => project.path === colorMenu.key)?.color || colors[colorMenu.key]) === color ? 'selected' : ''} style={{ background: color }} onClick={() => setColor(colorMenu.key, color)}/>)}<button role="menuitem" className="tab-color-clear" onClick={() => setColor(colorMenu.key, null)}>Sin color</button></div>
  const help = <span id="project-tabs-help" className="visually-hidden">
    Arrastra las pestañas para cambiar su orden o usa Alt y las flechas {onTop ? 'izquierda y derecha' : 'arriba y abajo'}.
  </span>
  const style = { '--tab-label-width': tabLabelWidth + 'px' } as React.CSSProperties

  if (onTop) {
    const canScroll = allProjects.length > 0 && (overflow.left || overflow.right)
    return <nav className="project-tabs" aria-label="Proyectos" style={style} onKeyDown={onEscape}>
      {libraryButton}
      {help}
      {canScroll && <button className="tabs-scroll" aria-label="Desplazar pestañas a la izquierda" disabled={!overflow.left} onClick={() => scrollTabs(-1)}><ChevronLeft size={14}/></button>}
      {list}
      {canScroll && <button className="tabs-scroll" aria-label="Desplazar pestañas a la derecha" disabled={!overflow.right} onClick={() => scrollTabs(1)}><ChevronRight size={14}/></button>}
      {addButton}
      {colorPicker}
    </nav>
  }

  return <div className="project-switcher" ref={switcherRef} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) closeSwitcher()
  }} onKeyDown={onEscape}>
    <button type="button" className="project-switcher-trigger" ref={triggerRef} title="Proyectos" aria-label="Proyectos" aria-expanded={open} aria-controls={open ? 'project-switcher-panel' : undefined} onClick={toggleSwitcher}><FolderOpen size={18} aria-hidden="true"/><span>Proyectos</span></button>
    {open && <nav className="project-switcher-panel" id="project-switcher-panel" ref={panelRef} aria-label="Cambiar de proyecto" style={style}>
      <div className="project-switcher-header">{libraryButton}{addButton}</div>
      {help}
      {list}
      {colorPicker}
    </nav>}
  </div>
}
