import { useEffect, useState } from 'react'
import { ClipboardList, X } from 'lucide-react'
import type { AgentTask } from '../types.ts'

export function TasksDialog({ root, onClose, onOpen, onShowWorktree }: { root: string; onClose: () => void; onOpen: (task: AgentTask, start: boolean) => void; onShowWorktree: (task: AgentTask) => void }) {
  const [tasks, setTasks] = useState<AgentTask[]>([]), [loading, setLoading] = useState(true)
  const [title, setTitle] = useState(''), [prompt, setPrompt] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    let live = true
    window.gitGraph.tasks.list(root).then(items => { if (live) setTasks(items) }).catch(error => { if (live) setError(error.message || String(error)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [root])
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() } }
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true)
  }, [busy, onClose])
  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !title.trim() || !prompt.trim()) return
    setBusy(true); setError('')
    try {
      const task = await window.gitGraph.tasks.create(root, crypto.randomUUID(), title.trim(), prompt.trim())
      onOpen(task, true)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
      try { setTasks(await window.gitGraph.tasks.list(root)) } catch { /* Preserve the creation error. */ }
      setBusy(false)
    }
  }
  const remove = async (task: AgentTask) => {
    if (!window.confirm(`¿Eliminar la tarea «${task.title}» del historial? Se conservan su rama, worktree y conversación.`)) return
    setBusy(true); setError('')
    try { await window.gitGraph.tasks.delete(root, task.id); setTasks(items => items.filter(item => item.id !== task.id)); window.dispatchEvent(new Event('agent-tasks-changed')) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <div className="issues-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}><div className="issues-page tasks-page" role="dialog" aria-modal="true" aria-label="Tareas de agente">
    <header className="issues-head"><h2><ClipboardList size={18}/> Tareas de agente</h2><button type="button" className="tool-button" aria-label="Cerrar" disabled={busy} onClick={onClose}><X size={18}/></button></header>
    <div className="tasks-body"><form className="tasks-create" onSubmit={create}><h3>Nueva tarea</h3><p>Se creará una rama y un worktree desde el último commit; los cambios sin confirmar no se incluyen. El agente se ejecutará desde ese worktree y podrá editar archivos.</p>
      <label className="action-label">Título<input value={title} maxLength={120} onChange={event => setTitle(event.target.value)} disabled={busy} required/></label>
      <label className="action-label">Instrucciones<textarea rows={4} value={prompt} maxLength={20000} onChange={event => setPrompt(event.target.value)} disabled={busy} required/></label>
      <button className="settings-save" type="submit" disabled={busy || !title.trim() || !prompt.trim()}>{busy ? 'Creando…' : 'Crear tarea y comenzar'}</button>
    </form>
    {error && <p className="action-error" role="alert">{error}</p>}
    <section className="tasks-list" aria-label="Tareas del repositorio"><h3>Tareas de este repositorio</h3>{loading ? <p>Cargando tareas…</p> : !tasks.length ? <p>Aún no hay tareas.</p> : <ul>{tasks.slice().reverse().map(task => <li key={task.id}><div><b>{task.title}</b><small>{task.branch} · {task.status === 'created' ? 'Worktree creado' : task.status === 'creating' ? 'Creación pendiente de comprobar' : 'Falló la creación'}</small><small title={task.worktree}>{task.worktree}</small>{task.error && <p className="action-error">{task.error}</p>}</div>{task.status === 'created' && <div className="tasks-actions"><button type="button" disabled={busy} aria-label={`Abrir worktree de ${task.title}`} onClick={() => onShowWorktree(task)}>Abrir worktree</button><button type="button" disabled={busy} aria-label={`Abrir chat de ${task.title}`} onClick={() => onOpen(task, false)}>Abrir chat</button></div>}<button type="button" disabled={busy} aria-label={`Eliminar tarea ${task.title}`} onClick={() => void remove(task)}>Eliminar</button></li>)}</ul>}</section></div>
  </div></div>
}
