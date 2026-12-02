import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, GitBranch, History, Pencil, Play, Plus, Trash2, X, Zap } from 'lucide-react'
import type { AgentRoutine, AgentTask } from '../types.ts'
import { MarkdownEditor } from './markdown-editor.tsx'
import { ForgeMarkdown } from './issues.tsx'

const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' })
const formatDate = (value: number) => dateFormat.format(value)
const lastRun = (routine: AgentRoutine) => routine.lastRunAt ? `Última ejecución: ${formatDate(routine.lastRunAt)}` : 'Sin ejecutar'
const RAIL_RUNS = 5

export type RunStatus = (run: AgentTask) => { label: string; tone: string }

export function RoutineList({ routines, runs, loading, error, selected, selectedRun, drafting, disabled, status, onSelect, onSelectRun, onNew }: {
  routines: AgentRoutine[]; runs: Map<string, AgentTask[]>; loading: boolean; error: string; selected: string | null; selectedRun: string | null
  drafting: boolean; disabled: boolean; status: RunStatus
  onSelect: (id: string) => void; onSelectRun: (routine: string, run: string) => void; onNew: () => void
}) {
  return <>
    <header className="agent-board-rail-header">
      <h2><Zap size={14}/> Rutinas{!loading && <small className="agent-board-count">{routines.length}</small>}</h2>
      <button type="button" className="tool-button" title="Nueva rutina" aria-label="Nueva rutina" disabled={disabled || loading} onClick={onNew}><Plus size={16}/></button>
    </header>
    <div className="agent-board-issue-list">
      {error && <p className="action-error" role="alert">{error}</p>}
      {loading && <p className="panel-empty" role="status">Cargando rutinas…</p>}
      {!loading && !error && !routines.length && <div className="agent-work-empty">
        <p>Guarda un prompt para lanzarlo cuando quieras.</p>
        {!drafting && <button type="button" className="agent-board-button primary" disabled={disabled} onClick={onNew}><Plus size={15}/> Nueva rutina</button>}
      </div>}
      <ul className="agent-work-tree">{routines.map(routine => {
        const history = runs.get(routine.id) || []
        return <li key={routine.id}>
          <button type="button" className="agent-board-row agent-board-issue" aria-pressed={selected === routine.id && !selectedRun} disabled={disabled} title={routine.title} onClick={() => onSelect(routine.id)}>
            <Zap size={14}/>
            <span><strong>{routine.title}</strong><small>{lastRun(routine)}</small></span>
            <small className="agent-board-count" title="Ejecuciones">{history.length}</small>
          </button>
          {history.length > 0 && <ul className="agent-work-tasks">{history.slice(0, RAIL_RUNS).map(run => {
            const state = status(run)
            return <li key={run.id}>
              <button type="button" className="agent-work-task" aria-pressed={selectedRun === run.id} disabled={disabled} title={`${formatDate(run.createdAt)} · ${state.label}`} onClick={() => onSelectRun(routine.id, run.id)}>
                <i className={`agent-work-dot is-${state.tone}`} aria-hidden="true"/>
                <span>{formatDate(run.createdAt)}</span>
                <small>{state.label}</small>
              </button>
            </li>
          })}</ul>}
        </li>
      })}</ul>
    </div>
  </>
}

/** Read-only view of a routine: its prompt and the history of its runs. */
export function RoutineDetail({ routine, runs, busy, status, onEdit, onRun, onSelectRun }: {
  routine: AgentRoutine; runs: AgentTask[]; busy: boolean; status: RunStatus
  onEdit: () => void; onRun: () => Promise<void>; onSelectRun: (run: string) => void
}) {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const run = async () => {
    if (running || busy) return
    setRunning(true); setError('')
    try { await onRun() } catch (error) { if (mounted.current) setError(message(error)) } finally { if (mounted.current) setRunning(false) }
  }

  return <div className="agent-routine-editor" role="region" aria-label={`Rutina ${routine.title}`}>
    <header className="agent-routine-bar">
      <h2>{routine.title}</h2>
      <button className="agent-routine-action" type="button" disabled={running} onClick={onEdit}><Pencil size={13}/> Editar</button>
      <button className="agent-routine-action primary" type="button" disabled={running || busy} onClick={run}><Play size={13}/> {running ? 'Iniciando…' : 'Ejecutar'}</button>
    </header>
    <div className="agent-routine-body">
      {error && <p className="action-error" role="alert">{error}</p>}
      <p className="agent-routine-intro">Creada el {formatDate(routine.createdAt)}{routine.updatedAt !== routine.createdAt && ` · editada el ${formatDate(routine.updatedAt)}`}. Cada ejecución trabaja en su propia rama y worktree desde el último commit.</p>
      <section className="agent-routine-card" aria-label="Prompt de la rutina">
        <h3>Prompt</h3>
        <div className="markdown-editor-preview"><ForgeMarkdown text={routine.prompt}/></div>
      </section>
      <section className="agent-routine-card" aria-label="Historial de ejecuciones">
        <h3><History size={13}/> Historial <small className="agent-board-count">{runs.length}</small></h3>
        {!runs.length ? <p className="agent-routine-empty">Aún no se ha ejecutado.</p> : <ul className="agent-routine-runs">{runs.map(item => {
          const state = status(item)
          return <li key={item.id}><button type="button" onClick={() => onSelectRun(item.id)}>
            <i className={`agent-work-dot is-${state.tone}`} aria-hidden="true"/>
            <span>{formatDate(item.createdAt)}</span>
            <small>{state.label}</small>
            <small className="agent-routine-branch" title={item.branch}><GitBranch size={12}/>{item.branch}</small>
          </button></li>
        })}</ul>}
      </section>
    </div>
  </div>
}

/** Header shown above the chat of one run, with a way back to the routine. */
export function RoutineRunHeader({ routine, run, status, busy, onBack, onWorktree }: {
  routine: AgentRoutine; run: AgentTask; status: RunStatus; busy: boolean; onBack: () => void; onWorktree: () => void
}) {
  return <header className="agent-routine-bar">
    <button type="button" className="tool-button" title={`Volver a ${routine.title}`} aria-label="Volver a la rutina" onClick={onBack}><ArrowLeft size={15}/></button>
    <h2>{routine.title} <small>· {formatDate(run.createdAt)} · {status(run).label}</small></h2>
    {run.status === 'created' && <button className="agent-routine-action" type="button" disabled={busy} onClick={onWorktree}><GitBranch size={13}/> Abrir worktree</button>}
  </header>
}

type Draft = { title: string; prompt: string }
// Unsaved edits outlive the editor, so switching board sections or leaving the board keeps them.
const drafts = new Map<string, Draft>()
const draftKey = (root: string, routine?: AgentRoutine) => `${root}\n${routine?.id ?? 'new'}`

/** Edits a routine (or drafts a new one when `routine` is undefined). */
export function RoutineEditor({ root, routine, busy, onSave, onDelete, onRun, onBusy, onCancel }: {
  root: string; routine?: AgentRoutine; busy: boolean
  onSave: (draft: Draft) => Promise<AgentRoutine>
  onDelete: (routine: AgentRoutine) => Promise<void>
  onRun: (routine: AgentRoutine, draft: Draft) => Promise<void>
  onBusy: (busy: boolean) => void
  onCancel: () => void
}) {
  const key = draftKey(root, routine)
  const [title, setTitle] = useState(() => drafts.get(key)?.title ?? routine?.title ?? '')
  const [prompt, setPrompt] = useState(() => drafts.get(key)?.prompt ?? routine?.prompt ?? '')
  const edit = (next: Draft) => {
    setTitle(next.title); setPrompt(next.prompt)
    if (routine ? next.title === routine.title && next.prompt === routine.prompt : !next.title && !next.prompt) drafts.delete(key)
    else drafts.set(key, next)
  }
  const [working, setWorking] = useState<'' | 'save' | 'run' | 'delete'>('')
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const dirty = !routine || title.trim() !== routine.title || prompt.trim() !== routine.prompt
  const valid = !!title.trim() && !!prompt.trim()
  const locked = !!working

  async function perform(kind: 'save' | 'run' | 'delete', action: () => Promise<unknown>) {
    setWorking(kind); onBusy(true); setError('')
    try {
      await action()
      drafts.delete(key)
    } catch (error) {
      if (mounted.current) setError(message(error))
    } finally {
      if (mounted.current) setWorking('')
      onBusy(false)
    }
  }

  const draft = () => ({ title: title.trim(), prompt: prompt.trim() })
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!locked && valid && dirty) void perform('save', () => onSave(draft()))
  }
  const run = () => {
    if (locked || busy || !valid) return
    const execution = draft()
    void perform('run', async () => onRun(routine ?? await onSave(execution), execution))
  }
  const remove = () => {
    if (routine && !locked && window.confirm(`¿Eliminar la rutina «${routine.title}»? Las ramas y worktrees de sus ejecuciones no se borran.`)) void perform('delete', () => onDelete(routine))
  }
  const cancel = () => {
    if (locked) return
    drafts.delete(key)
    onCancel()
  }

  const shortcut = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); run() }
  }

  return <form className="agent-routine-editor" onSubmit={save} onKeyDown={shortcut} aria-label={routine ? `Editar rutina ${routine.title}` : 'Nueva rutina'}>
    <header className="agent-routine-bar">
      <h2>{routine ? `Editar · ${routine.title}` : 'Nueva rutina'}</h2>
      {routine && <button className="agent-routine-action danger" type="button" title="Eliminar rutina" aria-label="Eliminar" disabled={locked} onClick={remove}><Trash2 size={14}/></button>}
      <button className="agent-routine-action" type="button" disabled={locked} onClick={cancel}><X size={13}/> Cancelar</button>
      <button className="agent-routine-action" type="submit" disabled={locked || !valid || !dirty}>{working === 'save' ? 'Guardando…' : 'Guardar'}</button>
      <button className="agent-routine-action primary" type="button" title="Ejecutar (Ctrl+Enter)" disabled={locked || busy || !valid} onClick={run}>
        <Play size={13}/> {working === 'run' ? 'Iniciando…' : !routine ? 'Guardar y ejecutar' : dirty ? 'Ejecutar solo esta vez' : 'Ejecutar'}
      </button>
    </header>
    <div className="agent-routine-body">
      <p className="agent-routine-intro">{routine && 'Los cambios solo se aplican a futuras ejecuciones si pulsas Guardar; «Ejecutar solo esta vez» usa el texto editado sin guardarlo. '}Cada ejecución trabaja en su propia rama y worktree desde el último commit.</p>
      {error && <p className="action-error" role="alert">{error}</p>}
      <label className="action-label">Título<input autoFocus={!routine} value={title} maxLength={120} disabled={locked} required placeholder="Ej. Revisar dependencias obsoletas" onChange={event => edit({ title: event.target.value, prompt })}/></label>
      <MarkdownEditor label="Prompt" value={prompt} rows={12} maxLength={20000} disabled={locked} placeholder="Qué debe hacer el agente cada vez que lances esta rutina" onChange={value => edit({ title, prompt: value })} footer={<span>{prompt.length.toLocaleString('es')} / 20.000</span>}/>
    </div>
  </form>
}
