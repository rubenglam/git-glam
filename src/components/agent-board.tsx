import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, BotMessageSquare, ChevronRight, CircleDot, ClipboardList, ExternalLink, FolderOpen, GitBranch, Globe, Lightbulb, ListTodo, MessageSquare, Plus, RefreshCw, Search, Settings2, Trash2, X, Zap } from 'lucide-react'
import type { AgentRoutine, AgentTask, TaskIssue } from '../types.ts'
import { loadConversationActivity, type AgentActivity } from './agent-chat.tsx'
import { fetchBoardIssues, ForgeDetail, ForgeExplorer, ForgeNav } from './issues.tsx'
import { AiFiles } from './ai-files.tsx'
import { FileViewer } from './file-viewer.tsx'
import { ImprovementsPanel } from './improvements.tsx'
import { RoutineDetail, RoutineEditor, RoutineList, RoutineRunHeader, type RunStatus } from './routines.tsx'
import { useRoutines } from '../hooks/use-routines.ts'
import { AiQuota } from './ai-quota.tsx'

type BoardIssue = TaskIssue & { state?: 'open' | 'closed'; labels?: { name: string }[] }
type IssueScope = BoardIssue | 'unlinked' | null
export type BoardConversation = { root: string; dock: HTMLDivElement; rail?: HTMLDivElement; task?: AgentTask }

const boardShortcuts = [
  { id: 'forge', label: 'Repositorio remoto: issues, merge requests, milestones y pipelines', icon: Globe },
  { id: 'improvements', label: 'Mejoras', icon: Lightbulb },
  { id: 'routines', label: 'Rutinas: prompts guardados para lanzar como tareas', icon: Zap },
  { id: 'chat', label: 'Chat', icon: BotMessageSquare },
  { id: 'config', label: 'Configuración del proyecto', icon: Settings2 },
] as const
type BoardSection = (typeof boardShortcuts)[number]['id'] | 'tasks'
// The board unmounts when leaving it; remember where the user was per project.
type RoutineView = { routine: string | null; run: string | null; editing: boolean }
const boardMemory = new Map<string, { section: BoardSection } & RoutineView>()

const taskStatus = { created: 'Worktree disponible', creating: 'Creación por comprobar', failed: 'Error al crear el worktree' }
const activityLabel: Record<AgentActivity, string> = { pending: 'Pendiente de enviar', working: 'En ejecución', waiting: 'Espera aprobación', answered: 'Respuesta disponible', error: 'Error del agente', stopped: 'Ejecución detenida' }
type TaskTone = AgentActivity | 'idle' | 'creating' | 'failed'
const taskFilters: { id: string; label: string; tones?: TaskTone[] }[] = [
  { id: 'pending', label: 'Pendientes', tones: ['idle', 'pending', 'creating'] },
  { id: 'working', label: 'En curso', tones: ['working'] },
  { id: 'waiting', label: 'En espera', tones: ['waiting'] },
  { id: 'answered', label: 'Con respuesta', tones: ['answered'] },
  { id: 'error', label: 'Con error', tones: ['failed', 'error'] },
  { id: 'stopped', label: 'Detenidas', tones: ['stopped'] },
  { id: 'all', label: 'Todas' },
]
const rowStatus: Record<TaskTone, string> = {
  idle: 'Disponible', pending: 'Por enviar', creating: 'Por comprobar', working: 'En curso',
  waiting: 'En espera', answered: 'Con respuesta', error: 'Error', failed: 'Error', stopped: 'Detenida',
}
const taskDate = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' })
const taskTimestamp = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function NewTask({ root, target, issues, routines, busy, onCreated, onFailed, onBusy }: {
  root: string; target: { issue?: BoardIssue; focus?: boolean } | null; issues: BoardIssue[]; routines: AgentRoutine[]; busy: boolean; onCreated: (task: AgentTask) => void; onFailed: () => void; onBusy: (busy: boolean) => void
}) {
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [issueUrl, setIssueUrl] = useState('')
  const [extraIssue, setExtraIssue] = useState<BoardIssue>()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const titleField = useRef<HTMLInputElement>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (!target) return
    setExtraIssue(target.issue)
    setIssueUrl(target.issue?.url || '')
    if (target.focus) titleField.current?.focus()
  }, [target])
  const choices = extraIssue && !issues.some(item => item.url === extraIssue.url) ? [extraIssue, ...issues] : issues
  const chosen = choices.find(item => item.url === issueUrl)
  const canCreate = !creating && !busy && Boolean(title.trim() && prompt.trim())

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canCreate) return
    setCreating(true)
    onBusy(true)
    setError('')
    try {
      const reference = chosen && { number: chosen.number, title: chosen.title, url: chosen.url }
      const task = await window.gitGraph.tasks.create(root, crypto.randomUUID(), title.trim(), prompt.trim(), reference)
      if (mounted.current) {
        setTitle('')
        setPrompt('')
        onCreated(task)
      }
    } catch (error) {
      if (mounted.current) {
        setError(message(error))
        onFailed()
      }
    } finally {
      if (mounted.current) {
        setCreating(false)
        onBusy(false)
      }
    }
  }

  return <form className="agent-board-create agent-task-composer" aria-label="Nueva tarea" onSubmit={submit}>
    <input ref={titleField} aria-label="Título" placeholder="Título de la tarea" value={title} maxLength={120} disabled={creating} required onChange={event => setTitle(event.target.value)}/>
    <textarea aria-label="Instrucciones" placeholder="¿En qué debe trabajar el agente?" value={prompt} rows={3} maxLength={20000} disabled={creating} required onChange={event => setPrompt(event.target.value)} onKeyDown={event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault()
        if (canCreate) event.currentTarget.form?.requestSubmit()
      }
    }}/>
    {error && <p className="action-error" role="alert">{error}</p>}
    <div className="agent-task-composer-footer">
      <div className="agent-task-composer-fields">
      <select aria-label="Issue" title="Vincular issue" value={issueUrl} disabled={creating} onChange={event => setIssueUrl(event.target.value)}>
        <option value="">Sin issue</option>
        {choices.map(item => <option key={item.url} value={item.url}>#{item.number} · {item.title}</option>)}
      </select>
      {routines.length > 0 && <select aria-label="Partir de una rutina" title="Partir de una rutina" value="" disabled={creating} onChange={event => {
        const routine = routines.find(item => item.id === event.target.value)
        if (routine) { setTitle(routine.title); setPrompt(routine.prompt) }
      }}>
        <option value="">Usar rutina…</option>
        {routines.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>}
      </div>
      <small><kbd>Enter</kbd> para crear · <kbd>Mayús+Enter</kbd> para un salto de línea</small>
      <button className="agent-board-button primary" type="submit" disabled={!canCreate}><Plus size={15} aria-hidden="true"/>{creating ? 'Creando…' : 'Crear tarea'}</button>
    </div>
  </form>
}

export function AgentBoard({ root, configRoot, busy, activity, showImprovements = false, onConversation, onWorktree, onTaskCreated, onTaskLaunch }: {
  root: string; configRoot: string; busy: boolean; activity: Record<string, AgentActivity>; showImprovements?: boolean; onConversation: (conversation: BoardConversation | null) => void; onWorktree: (task: AgentTask) => void; onTaskCreated: () => void
  /** Starts the agent for a freshly created task without waiting for the user to send the prompt. */
  onTaskLaunch?: (task: AgentTask) => void
}) {
  const [selectedSection, setSelectedSection] = useState<BoardSection>(() => boardMemory.get(root)?.section ?? 'tasks')
  const [forgeSection, setForgeSection] = useState('issues')
  const [improvementsRail, setImprovementsRail] = useState<HTMLDivElement | null>(null)
  const [improvementsOpened, setImprovementsOpened] = useState(() => selectedSection === 'improvements')
  const section = selectedSection === 'improvements' && !showImprovements ? 'tasks' : selectedSection
  const [configFile, setConfigFile] = useState<{ root: string; path: string } | null>(null)
  const [issues, setIssues] = useState<BoardIssue[]>([])
  const [tasks, setTasks] = useState<AgentTask[]>([])
  const [savedActivity, setSavedActivity] = useState<Record<string, AgentActivity>>({})
  const [taskLoading, setTaskLoading] = useState(true)
  const [issueLoading, setIssueLoading] = useState(true)
  const [taskError, setTaskError] = useState('')
  const [linkError, setLinkError] = useState('')
  const [issueRefresh, setIssueRefresh] = useState(0)
  const [taskRefresh, setTaskRefresh] = useState(0)
  const [query, setQuery] = useState('')
  const [taskFilter, setTaskFilter] = useState('all')
  const [issueScope, setIssueScope] = useState<IssueScope>(null)
  const [draftTarget, setDraftTarget] = useState<{ issue?: BoardIssue; focus?: boolean } | null>(null)
  const [selectedTask, setSelectedTask] = useState<string | null>(null)
  const [detail, setDetail] = useState(false)
  const [creating, setCreating] = useState(false)
  const [dock, setDock] = useState<HTMLDivElement | null>(null)
  const [projectChatDock, setProjectChatDock] = useState<HTMLDivElement | null>(null)
  const [projectChatRail, setProjectChatRail] = useState<HTMLDivElement | null>(null)
  const [configRail, setConfigRail] = useState<HTMLDivElement | null>(null)
  const { routines, loading: routinesLoading, error: routinesError, update: updateRoutines } = useRoutines(root)
  // routine: null selects the first one, 'new' opens an empty draft; run: a run whose chat is open.
  const [routineView, setRoutineView] = useState<RoutineView>(() => {
    const saved = boardMemory.get(root)
    return { routine: saved?.routine ?? null, run: saved?.run ?? null, editing: saved?.editing ?? false }
  })
  useEffect(() => { boardMemory.set(root, { section: selectedSection, ...routineView }) }, [root, selectedSection, routineView])
  const [routineBusy, setRoutineBusy] = useState(false)
  const [routineDock, setRoutineDock] = useState<HTMLDivElement | null>(null)

  // Open issues feed the issue picker and enrich task groups with state and labels.
  useEffect(() => {
    let live = true
    setIssueLoading(true)
    fetchBoardIssues(root, 'open', issueRefresh > 0).then(result => { if (live) setIssues(result.items) }, () => {}).finally(() => { if (live) setIssueLoading(false) })
    return () => { live = false }
  }, [root, issueRefresh])

  useEffect(() => {
    let live = true
    setTaskLoading(true)
    setTaskError('')
    window.gitGraph.tasks.list(root).then(async items => {
      if (!live) return
      setTasks(items)
      const entries = await Promise.all(items.filter(item => item.status === 'created').map(async item => {
        const status = await loadConversationActivity(item.worktree).catch(() => undefined)
        return status ? [[item.worktree, status] as const] : []
      }))
      if (live) setSavedActivity(Object.fromEntries(entries.flat()))
    }, error => {
      if (live) setTaskError(message(error))
    }).finally(() => { if (live) setTaskLoading(false) })
    return () => { live = false }
  }, [root, taskRefresh])

  useEffect(() => {
    const refresh = () => setTaskRefresh(value => value + 1)
    window.addEventListener('agent-tasks-changed', refresh)
    return () => window.removeEventListener('agent-tasks-changed', refresh)
  }, [])

  const remoteIssues = new Map(issues.map(issue => [issue.url, issue]))
  const issueOf = (item: AgentTask): BoardIssue | undefined => item.issue && (remoteIssues.get(item.issue.url) || item.issue)
  const boardTasks = tasks.filter(item => !item.routine).sort((a, b) => b.createdAt - a.createdAt)
  const scopedIssue = issueScope && issueScope !== 'unlinked' ? remoteIssues.get(issueScope.url) ?? issueScope : undefined
  const issueGroups = new Map<string, { issue: BoardIssue; count: number }>()
  let unlinkedCount = 0
  for (const item of boardTasks) {
    const linked = issueOf(item)
    if (linked) {
      const group = issueGroups.get(linked.url)
      if (group) group.count += 1
      else issueGroups.set(linked.url, { issue: linked, count: 1 })
    } else unlinkedCount += 1
  }
  if (scopedIssue && !issueGroups.has(scopedIssue.url)) issueGroups.set(scopedIssue.url, { issue: scopedIssue, count: 0 })
  const task = boardTasks.find(item => item.id === selectedTask)
  const issue = task && issueOf(task)
  const showIssueTabs = Boolean(issue && (remoteIssues.has(issue.url) || detail))
  const routine = routineView.routine === 'new' ? undefined : routines.find(item => item.id === routineView.routine) ?? routines[0]
  const routineDraft = routineView.routine === 'new' || !routine
  const routineRuns = new Map<string, AgentTask[]>()
  for (const item of [...tasks].sort((a, b) => b.createdAt - a.createdAt)) {
    if (item.routine) routineRuns.set(item.routine.id, [...(routineRuns.get(item.routine.id) || []), item])
  }
  const run = !routineDraft && routineView.run ? routineRuns.get(routine.id)?.find(item => item.id === routineView.run) : undefined
  const chatTask = section === 'tasks' && !detail && task?.status === 'created' ? task
    : section === 'routines' && run?.status === 'created' ? run : null
  const chatDock = section === 'routines' ? routineDock : dock
  const configPath = configFile?.root === configRoot ? configFile.path : undefined
  const needle = query.trim().toLowerCase().replace(/^#/, '')

  useEffect(() => {
    if (section === 'chat' && projectChatDock && projectChatRail) {
      onConversation({ root: configRoot, dock: projectChatDock, rail: projectChatRail })
    } else {
      onConversation(chatTask && chatDock ? { root: chatTask.worktree, task: chatTask, dock: chatDock } : null)
    }
    return () => onConversation(null)
  }, [chatTask, chatDock, configRoot, onConversation, projectChatDock, projectChatRail, section])

  async function removeTask(target: AgentTask) {
    if (!window.confirm(`¿Eliminar la tarea «${target.title}» del historial? Se conservan su rama, worktree y conversación.`)) return
    setTaskError('')
    try {
      await window.gitGraph.tasks.delete(root, target.id)
      setTasks(items => items.filter(item => item.id !== target.id))
      setSelectedTask(null)
    } catch (error) { setTaskError(message(error)) }
  }

  function select(taskId: string | null) {
    setSelectedTask(taskId)
    setDetail(false)
    setLinkError('')
  }

  function newTask(target?: BoardIssue) {
    select(null)
    if (issueScope) setIssueScope(target ?? 'unlinked')
    setDraftTarget({ issue: target, focus: true })
  }

  function filterByIssue(scope: IssueScope) {
    select(null)
    setIssueScope(scope)
    setDraftTarget({ issue: scope === 'unlinked' ? undefined : scope ?? undefined })
  }

  // Called from the remote repository explorer: jump to the board ready to start work on that issue.
  function startIssue(item: any) {
    setSelectedSection('tasks')
    newTask({ number: item.number, title: item.title, url: item.url, state: item.state, labels: item.labels })
  }

  function refresh() {
    setIssueRefresh(value => value + 1)
    setTaskRefresh(value => value + 1)
  }

  const showRoutine = (id: string | null, patch: Partial<RoutineView> = {}) => setRoutineView({ routine: id, run: null, editing: false, ...patch })

  async function saveRoutine(draft: { title: string; prompt: string }) {
    const now = Date.now()
    const saved: AgentRoutine = routine && !routineDraft
      ? { ...routine, ...draft, updatedAt: now }
      : { id: crypto.randomUUID(), ...draft, createdAt: now, updatedAt: now, lastRunAt: null }
    await updateRoutines(items => items.some(item => item.id === saved.id) ? items.map(item => item.id === saved.id ? saved : item) : [...items, saved])
    showRoutine(saved.id)
    return saved
  }

  async function deleteRoutine(target: AgentRoutine) {
    await updateRoutines(items => items.filter(item => item.id !== target.id))
    showRoutine(null)
  }

  // A run is a task tagged with its routine: it gets its own worktree, starts right away and stays in this section.
  async function runRoutine(target: AgentRoutine, execution: { title: string; prompt: string }) {
    let created: AgentTask
    try {
      created = await window.gitGraph.tasks.create(root, crypto.randomUUID(), execution.title, execution.prompt, undefined, { id: target.id, title: target.title })
    } catch (error) {
      setTaskRefresh(value => value + 1)
      throw error
    }
    setTasks(items => [...items, created])
    onTaskLaunch?.(created)
    showRoutine(target.id, { run: created.id })
    onTaskCreated()
    // The run exists already; failing to record the date must not report the run as failed.
    updateRoutines(items => items.map(item => item.id === target.id ? { ...item, lastRunAt: Date.now() } : item)).catch(() => {})
  }

  const activityOf = (item: AgentTask) => item.status === 'created' ? activity[item.worktree] ?? savedActivity[item.worktree] : undefined
  const statusOf = (item: AgentTask) => { const current = activityOf(item); return current ? activityLabel[current] : taskStatus[item.status] }
  const runStatus = (item: AgentTask): ReturnType<RunStatus> & { tone: TaskTone } => ({ label: statusOf(item), tone: item.status === 'created' ? activityOf(item) || 'idle' : item.status })
  const selectedStatus = task && runStatus(task)
  const tones = taskFilters.find(filter => filter.id === taskFilter)?.tones
  const visibleTasks = boardTasks.filter(item => {
    if (issueScope === 'unlinked' && item.issue) return false
    if (scopedIssue && item.issue?.url !== scopedIssue.url) return false
    if (tones && !tones.includes(runStatus(item).tone)) return false
    const linked = issueOf(item)
    const issueText = linked ? `${linked.number} ${linked.title} ${linked.labels?.map(label => label.name).join(' ') || ''}` : 'Sin issue'
    return `${item.title} ${item.branch} ${issueText}`.toLowerCase().includes(needle)
  })

  return <div className={`agent-board${section === 'tasks' ? ' agent-board-task-layout' : ''}${section === 'tasks' ? ' agent-board-task-layout-expanded' : ''}`}>
    <aside className="agent-board-issues" aria-label="Explorador de agentes">
      <div className="repository-file-tabs agent-board-navigation" role="group" aria-label="Vista de agentes">
        <button type="button" title="Tablero" aria-label="Tablero" aria-pressed={section === 'tasks'} onClick={() => setSelectedSection('tasks')}><ClipboardList size={16} aria-hidden="true"/></button>
        {boardShortcuts.filter(item => item.id !== 'improvements' || showImprovements).map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" title={label} aria-label={label} aria-pressed={section === id} onClick={() => {
            setSelectedSection(id)
            if (id === 'improvements') setImprovementsOpened(true)
          }}><Icon size={16} aria-hidden="true"/></button>
        ))}
      </div>
      <div ref={setImprovementsRail} className="agent-improvements-rail" hidden={section !== 'improvements'}/>
      {section === 'forge' && <>
        <div className="agent-forge-rail"><ForgeNav root={root} section={forgeSection} onSection={setForgeSection}/></div>
      </>}
      {section === 'routines' && <RoutineList routines={routines} runs={routineRuns} loading={routinesLoading} error={routinesError} selected={routineDraft ? null : routine.id} selectedRun={run?.id ?? null} drafting={routineDraft} disabled={routineBusy} status={runStatus} onSelect={id => showRoutine(id)} onSelectRun={(id, runId) => showRoutine(id, { run: runId })} onNew={() => showRoutine('new')}/>}
      {section === 'chat' && <div className="agent-conversation-rail" ref={setProjectChatRail}/>}
      {section === 'config' && <>
        <header className="agent-board-rail-header"><h2>Configuración</h2></header>
        <div className="agent-config-rail" ref={setConfigRail}/>
      </>}
      {section !== 'tasks' && <AiQuota/>}
      {section === 'tasks' && <aside className="agent-task-issue-panel" aria-label="Filtrar tareas por issue">
      <ul className="agent-task-issue-options">
        <li><button type="button" aria-pressed={issueScope === null} disabled={creating} onClick={() => filterByIssue(null)}>
          <ListTodo size={15} aria-hidden="true"/><span>Todas las tareas</span><small className="agent-board-count">{boardTasks.length}</small>
        </button></li>
        <li><button type="button" aria-pressed={issueScope === 'unlinked'} disabled={creating} onClick={() => filterByIssue('unlinked')}>
          <CircleDot size={15} aria-hidden="true"/><span>Sin issue</span><small className="agent-board-count">{unlinkedCount}</small>
        </button></li>
        {[...issueGroups.values()].map(({ issue: linked, count }) => <li key={linked.url}>
          <button type="button" aria-pressed={scopedIssue?.url === linked.url} disabled={creating} title={`#${linked.number} ${linked.title}`} onClick={() => filterByIssue(linked)}>
            <CircleDot size={15} aria-hidden="true"/><span><small>#{linked.number}</small> {linked.title}</span><small className="agent-board-count">{count}</small>
          </button>
        </li>)}
      </ul>
      <AiQuota/>
      </aside>}
    </aside>
    <section className="agent-board-main" aria-label="Tablero de agentes" hidden={section !== 'tasks'}>
      {taskError && <p className="action-error agent-task-error" role="alert">{taskError}</p>}
      <div className="agent-task-overview" hidden={Boolean(task)}>
        <div className="agent-task-list-bar">
          <div className="agent-task-filters" role="group" aria-label="Estado de las tareas">
            {taskFilters.map(filter => <button key={filter.id} type="button" aria-pressed={taskFilter === filter.id} onClick={() => setTaskFilter(filter.id)}>{filter.label}</button>)}
          </div>
          <div className="agent-board-filters agent-task-search">
            <label><Search size={14} aria-hidden="true"/><input aria-label="Buscar trabajo" placeholder="Buscar tareas…" value={query} onChange={event => setQuery(event.target.value)}/></label>
            <button type="button" className="tool-button" title="Actualizar tablero" aria-label="Actualizar tablero" disabled={creating || issueLoading || taskLoading} onClick={refresh}><RefreshCw size={15} className={issueLoading || taskLoading ? 'spin' : undefined} aria-hidden="true"/></button>
          </div>
        </div>
        {issueScope && <div className="agent-task-scope">
          <span title={scopedIssue?.title}>{scopedIssue ? `#${scopedIssue.number} ${scopedIssue.title}` : 'Sin issue'}</span>
          <button type="button" className="tool-button" title="Quitar filtro de issue" aria-label="Quitar filtro de issue" disabled={creating} onClick={() => filterByIssue(null)}><X size={14} aria-hidden="true"/></button>
        </div>}
        <div className="agent-task-list" aria-busy={taskLoading}>
          {taskLoading && !boardTasks.length && <p className="panel-empty" role="status">Cargando tareas…</p>}
          {!taskLoading && !taskError && !visibleTasks.length && <p className="panel-empty">{boardTasks.length ? 'No hay tareas que coincidan.' : 'Todavía no hay tareas. Crea la primera abajo.'}</p>}
          <ul aria-label="Tareas">{visibleTasks.map(item => {
            const linked = issueOf(item)
            const status = runStatus(item)
            const created = new Date(item.createdAt)
            return <li key={item.id}>
              <button type="button" className="agent-task-row" aria-label={`${item.title} · ${status.label}${linked ? ` · Issue #${linked.number}` : ''}`} disabled={creating} onClick={() => select(item.id)}>
                <span className="agent-task-row-status" title={status.label}><span className={`agent-work-dot is-${status.tone}`} aria-hidden="true"/>{rowStatus[status.tone]}</span>
                <span className="agent-task-row-subject">
                  {linked && <span className="agent-task-issue-ref" title={linked.title}>#{linked.number}</span>}
                  <strong title={item.title}>{item.title}</strong>
                  {linked?.labels?.length ? <span className="agent-task-labels">{linked.labels.map(label => <span key={label.name} title={label.name}>{label.name}</span>)}</span> : null}
                </span>
                <span className="agent-task-row-branch" title={item.branch}>{item.branch && <><GitBranch size={13} aria-hidden="true"/><span>{item.branch}</span></>}</span>
                <time dateTime={created.toISOString()} title={taskTimestamp.format(created)}>{taskDate.format(created)}</time>
                <ChevronRight size={14} aria-hidden="true"/>
              </button>
            </li>
          })}</ul>
        </div>
        <NewTask root={root} target={draftTarget} issues={issues} routines={routines} busy={busy || (taskLoading && !boardTasks.length)} onBusy={setCreating} onFailed={() => setTaskRefresh(value => value + 1)} onCreated={created => {
          setTasks(items => [...items.filter(item => item.id !== created.id), created])
          select(created.id)
          onTaskCreated()
        }}/>
      </div>
      {task && selectedStatus && <>
        <div className="agent-task-detail-bar">
          <button type="button" className="agent-board-button agent-task-back" onClick={() => select(null)}><ArrowLeft size={15} aria-hidden="true"/> Tareas</button>
          {issue && <button type="button" className="agent-board-button agent-task-detail-issue" title={issue.title} onClick={() => filterByIssue(issue)}>
            <span>#{issue.number} {issue.title}</span>
          </button>}
          <div className="agent-board-actions">
            {issue && <button type="button" className="agent-board-button" onClick={() => window.gitGraph.openIssue(issue.url).catch(error => setLinkError(message(error)))}><ExternalLink size={14} aria-hidden="true"/> Abrir issue</button>}
            <button type="button" className="agent-board-button primary" disabled={busy || creating || taskLoading} onClick={() => newTask(issue)}><Plus size={15} aria-hidden="true"/> Nueva tarea</button>
          </div>
        </div>
        {linkError && <p className="action-error agent-task-error" role="alert">{linkError}</p>}
        {showIssueTabs && <div className="agent-board-toolbar">
          <div className="agent-board-tabs" role="group" aria-label="Contenido del issue">
            <button type="button" aria-pressed={!detail} onClick={() => setDetail(false)}><ClipboardList size={15} aria-hidden="true"/> Trabajo</button>
            <button type="button" aria-pressed={detail} onClick={() => setDetail(true)}><MessageSquare size={15} aria-hidden="true"/> Conversación del issue</button>
          </div>
        </div>}
        {detail && issue ? <div className="agent-board-forge"><ForgeDetail key={issue.url} root={root} section="issues" item={issue}/></div> : <div className="agent-board-thread">
          <header className="agent-board-thread-header agent-task-header">
            <div className="agent-task-identity">
              <h2>{task.title}</h2>
              <div className="agent-task-meta">
                <span className={`agent-task-status is-${selectedStatus.tone}`}><span className={`agent-work-dot is-${selectedStatus.tone}`} aria-hidden="true"/>{selectedStatus.label}</span>
                <span className="agent-task-branch" title={task.branch}><GitBranch size={13} aria-hidden="true"/><span>{task.branch}</span></span>
              </div>
            </div>
            <div className="agent-board-task-actions">
              {task.status === 'created' && <button type="button" className="agent-board-button" disabled={busy} title={task.worktree} onClick={() => onWorktree(task)}><FolderOpen size={15} aria-hidden="true"/> Abrir worktree</button>}
              <button type="button" className="agent-board-button agent-task-delete" disabled={busy} title="Eliminar tarea" aria-label="Eliminar tarea" onClick={() => void removeTask(task)}><Trash2 size={15} aria-hidden="true"/></button>
            </div>
          </header>
          {task.status !== 'created' && <p className="action-error agent-task-error" role="alert">{task.error || taskStatus[task.status]}</p>}
          <div className="agent-board-dock" ref={setDock} hidden={!chatTask}/>
        </div>}
      </>}
    </section>
    {section === 'forge' && <div className="agent-board-main"><ForgeExplorer root={root} section={forgeSection} onCreateTask={startIssue}/></div>}
    {showImprovements && improvementsOpened && <div className="agent-board-main" hidden={section !== 'improvements'}>
      <ImprovementsPanel key={configRoot} root={configRoot} rail={improvementsRail}/>
    </div>}
    {section === 'routines' && <section className="agent-board-main agent-routines" aria-label="Rutinas">
      {routinesLoading ? <p className="agent-board-empty" role="status">Cargando rutinas…</p>
        : routineDraft || routineView.editing ? <RoutineEditor key={routineDraft ? 'new' : routine.id} root={root} routine={routineDraft ? undefined : routine} busy={busy} onBusy={setRoutineBusy} onSave={saveRoutine} onDelete={deleteRoutine} onRun={runRoutine} onCancel={() => showRoutine(routineDraft ? null : routine.id)}/>
        : run ? <>
          <RoutineRunHeader routine={routine} run={run} status={runStatus} busy={busy} onBack={() => showRoutine(routine.id)} onWorktree={() => onWorktree(run)}/>
          {run.status !== 'created' && <p className="action-error agent-routine-run-error" role="alert">{run.error || taskStatus[run.status]}</p>}
        </>
        : <RoutineDetail key={routine.id} routine={routine} runs={routineRuns.get(routine.id) || []} busy={busy} status={runStatus} onEdit={() => showRoutine(routine.id, { editing: true })} onRun={() => runRoutine(routine, routine)} onSelectRun={runId => showRoutine(routine.id, { run: runId })}/>}
      <div className="agent-board-dock" ref={setRoutineDock} hidden={!run || run.status !== 'created' || routineDraft || routineView.editing}/>
    </section>}
    {section === 'chat' && <section className="agent-board-main agent-project-chat" aria-label="Chat del proyecto">
      <header className="agent-board-thread-header"><h2>Chat del proyecto</h2></header>
      <div className="agent-board-dock" ref={setProjectChatDock}/>
    </section>}
    {section === 'config' && <section className="agent-board-main agent-project-config" aria-label="Configuración del proyecto">
      <div className="agent-project-files" hidden={Boolean(configPath)}><AiFiles key={configRoot} root={configRoot} rail={configRail} selectedPath={configPath} onSection={() => setConfigFile(null)} onSelect={path => setConfigFile({ root: configRoot, path })}/></div>
      {configPath && <FileViewer key={`${configRoot}:${configPath}`} root={configRoot} path={configPath} floatingActions closeLabel="Cerrar vista previa" onClose={() => setConfigFile(null)}/>}
    </section>}
  </div>
}
