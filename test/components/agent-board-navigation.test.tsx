import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { AgentBoard } from '../../src/components/agent-board.tsx'
import type { AgentTask } from '../../src/types.ts'

it('previews configuration from the active worktree and restores the selected conversation', async () => {
  const project = '/fixture/project'
  const worktree = '/fixture/worktree'
  const issue = { number: 12, title: 'Revisar el flujo', url: 'https://example.test/issues/12' }
  const task: AgentTask = {
    id: 'task-1', title: 'Revisar navegación', branch: 'agent/revisar', baseBranch: 'main', baseCommit: 'abc',
    worktree, repoKey: 'fixture', prompt: 'Revisar navegación', status: 'created', createdAt: 1, error: null,
  }
  const failed = { ...task, id: 'failed', worktree: '/fixture/failed', title: 'Tarea fallida', status: 'failed', createdAt: 2 }
  const aiFiles = vi.fn().mockResolvedValue({ files: [{ path: 'AGENTS.md' }, { path: '.codex/skills/ejemplo/SKILL.md' }, { path: '.codex/agents/reviewer.md' }], truncated: false })
  const previewFile = vi.fn().mockResolvedValue({ content: 'Instrucciones del worktree', truncated: false })
  const onConversation = vi.fn()
  const deleteTask = vi.fn().mockResolvedValue(undefined)
  Object.assign(window, { gitGraph: {
    forgeList: vi.fn().mockResolvedValue({ items: [issue] }),
    tasks: { list: vi.fn().mockResolvedValue([task, failed]), delete: deleteTask },
    agent: { load: vi.fn().mockResolvedValue({ tabs: [{ id: 'saved', messages: [{ role: 'assistant', text: 'Listo' }] }] }) },
    aiFiles, previewFile,
  } })

  const user = userEvent.setup()
  render(<AgentBoard root={project} configRoot={worktree} busy={false} activity={{}} onConversation={onConversation} onWorktree={() => {}} onTaskCreated={() => {}}/>)
  const board = within(screen.getByRole('region', { name: 'Tablero de agentes' }))
  await board.findByRole('button', { name: /revisar navegación.*respuesta disponible/i })
  expect(onConversation).toHaveBeenLastCalledWith(null)
  await user.click(board.getByRole('button', { name: 'Con error' }))
  expect(board.getByRole('button', { name: /tarea fallida/i })).toBeVisible()
  expect(board.queryByRole('button', { name: /revisar navegación/i })).toBeNull()
  await user.click(board.getByRole('button', { name: 'Con respuesta' }))
  expect(board.queryByRole('button', { name: /tarea fallida/i })).toBeNull()
  await user.click(await board.findByRole('button', { name: /revisar navegación/i }))
  await waitFor(() => expect(onConversation).toHaveBeenLastCalledWith({ root: worktree, task, dock: expect.any(HTMLDivElement) }))

  const explorer = screen.getByRole('complementary', { name: 'Explorador de agentes' })
  const navigation = within(explorer).getByRole('group', { name: 'Vista de agentes' })
  const configuration = within(navigation).getByRole('button', { name: 'Configuración del proyecto' })
  await user.click(configuration)
  expect(configuration).toHaveFocus()
  expect(within(explorer).getByRole('heading', { name: 'Configuración' })).toBeVisible()
  expect(onConversation).toHaveBeenLastCalledWith(null)
  expect(screen.queryByRole('region', { name: 'Tablero de agentes' })).toBeNull()
  const sections = within(explorer).getByRole('navigation', { name: 'Secciones de configuración' })
  await user.click(within(sections).getByRole('button', { name: /skills/i }))
  expect(screen.getByRole('heading', { name: 'Skills' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'ejemplo' }))
  expect(previewFile).toHaveBeenCalledWith(worktree, '.codex/skills/ejemplo/SKILL.md')
  await user.click(within(sections).getByRole('button', { name: /instrucciones/i }))
  expect(screen.getByRole('heading', { name: 'Instrucciones' })).toBeVisible()
  await user.click(await screen.findByRole('button', { name: /^AGENTS\.md/ }))
  expect(aiFiles).toHaveBeenCalledWith(worktree)
  expect(previewFile).toHaveBeenCalledWith(worktree, 'AGENTS.md')
  expect(await screen.findByText('Instrucciones del worktree')).toBeVisible()
  const actions = screen.getByRole('group', { name: 'Acciones del archivo' })
  expect(within(actions).getByRole('button', { name: 'Cerrar vista previa' })).toBeVisible()

  await user.click(within(navigation).getByRole('button', { name: 'Tablero' }))
  await waitFor(() => expect(onConversation).toHaveBeenLastCalledWith({ root: worktree, task, dock: expect.any(HTMLDivElement) }))
  await user.click(board.getByRole('button', { name: 'Tareas' }))
  expect(board.getByRole('button', { name: 'Con respuesta' })).toHaveAttribute('aria-pressed', 'true')
  await user.click(board.getByRole('button', { name: /revisar navegación/i }))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await user.click(screen.getByRole('button', { name: 'Eliminar tarea' }))
  await waitFor(() => expect(deleteTask).toHaveBeenCalledWith(project, task.id))
  expect(screen.queryByRole('button', { name: /revisar navegación/i })).toBeNull()
  confirm.mockRestore()
})

it('opens repository sections, improvements, and general chat inside the board', async () => {
  const project = '/fixture/board'
  const worktree = '/fixture/board-worktree'
  const forgeList = vi.fn().mockResolvedValue({ items: [] })
  const loadImprovements = vi.fn().mockResolvedValue([{ id: 'idea', title: 'Revisar el visor', description: 'Mejorar la búsqueda', files: [], effort: 'bajo' }])
  const onConversation = vi.fn()
  Object.assign(window, { gitGraph: {
    forgeInfo: vi.fn().mockResolvedValue({ provider: 'gitlab', owner: 'fixture', repo: 'board' }),
    forgeList,
    tasks: { list: vi.fn().mockResolvedValue([]) },
    improvements: { load: loadImprovements },
    agent: { onEvent: () => () => {} },
  } })

  const user = userEvent.setup()
  render(<AgentBoard root={project} configRoot={worktree} busy={false} activity={{}} showImprovements onConversation={onConversation} onWorktree={() => {}} onTaskCreated={() => {}}/>)
  const navigation = within(screen.getByRole('group', { name: 'Vista de agentes' }))
  await user.click(navigation.getByRole('button', { name: /repositorio remoto/i }))
  expect(screen.getByRole('region', { name: 'Issues' })).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Pipelines' }))
  expect(forgeList).toHaveBeenCalledWith(project, 'runs', expect.anything())

  await user.click(navigation.getByRole('button', { name: 'Mejoras' }))
  const ideas = within(screen.getByRole('region', { name: 'Mejoras con IA' }))
  await user.click(await screen.findByRole('radio', { name: /revisar el visor/i }))
  await user.type(ideas.getByLabelText('Notas adicionales (opcional)'), 'Conservar los filtros')
  expect(loadImprovements).toHaveBeenCalledWith(worktree)

  await user.click(navigation.getByRole('button', { name: 'Chat' }))
  expect(screen.getByRole('region', { name: 'Chat del proyecto' })).toBeVisible()
  await waitFor(() => expect(onConversation).toHaveBeenLastCalledWith({ root: worktree, dock: expect.any(HTMLDivElement), rail: expect.any(HTMLDivElement) }))
  expect(screen.queryByRole('dialog')).toBeNull()

  await user.click(navigation.getByRole('button', { name: 'Mejoras' }))
  expect(screen.getByLabelText('Notas adicionales (opcional)')).toHaveValue('Conservar los filtros')
})

it('filters multiple tasks by issue and creates from the composer prefilled by a remote issue', async () => {
  const project = '/fixture/work'
  const linked = { number: 7, title: 'Issue con trabajo', url: 'https://example.test/issues/7', state: 'open', labels: [] }
  const idle = { number: 8, title: 'Issue sin tareas', url: 'https://example.test/issues/8', state: 'open', labels: [] }
  const existing: AgentTask = {
    id: 'task-7', title: 'Primera tarea', branch: 'agent/primera', baseBranch: 'main', baseCommit: 'abc',
    worktree: '/fixture/w7', repoKey: 'fixture', prompt: 'Hacer algo', status: 'created', createdAt: 1, error: null,
    issue: { number: 7, title: linked.title, url: linked.url },
  }
  const created: AgentTask = { ...existing, id: 'task-8', title: 'Nueva para 8', worktree: '/fixture/w8', createdAt: 2, issue: { number: 8, title: idle.title, url: idle.url } }
  const second: AgentTask = { ...existing, id: 'second', title: 'Segunda tarea', worktree: '/fixture/second', createdAt: 3 }
  const unlinked: AgentTask = { ...existing, id: 'unlinked', title: 'Tarea independiente', worktree: '/fixture/unlinked', issue: undefined }
  const create = vi.fn().mockResolvedValue(created)
  Object.assign(window, { gitGraph: {
    forgeInfo: vi.fn().mockResolvedValue({ provider: 'github', owner: 'fixture', repo: 'work' }),
    forgeFacets: vi.fn().mockResolvedValue({}),
    forgeList: vi.fn().mockResolvedValue({ items: [{ ...linked, author: 'a', createdAt: '', comments: 0 }, { ...idle, author: 'a', createdAt: '', comments: 0 }] }),
    forgeDetail: vi.fn().mockResolvedValue({ title: idle.title, state: 'open', labels: [], assignees: [], comments: [], body: '' }),
    tasks: { list: vi.fn().mockResolvedValue([existing, second, unlinked]), create },
  } })

  const user = userEvent.setup()
  render(<AgentBoard root={project} configRoot={project} busy={false} activity={{ [second.worktree]: 'working' }} onConversation={() => {}} onWorktree={() => {}} onTaskCreated={() => {}}/>)
  const explorer = within(screen.getByRole('complementary', { name: 'Explorador de agentes' }))
  const board = within(screen.getByRole('region', { name: 'Tablero de agentes' }))
  expect(await board.findByRole('button', { name: /primera tarea.*issue #7/i })).toBeVisible()
  expect(board.getByRole('button', { name: /tarea independiente/i })).toBeVisible()
  expect(explorer.queryByRole('button', { name: 'Panel de issues' })).toBeNull()
  expect(screen.getByRole('complementary', { name: 'Filtrar tareas por issue' })).toBeVisible()
  const issuePanel = within(screen.getByRole('complementary', { name: 'Filtrar tareas por issue' }))
  expect(issuePanel.queryByRole('button', { name: /issue sin tareas/i })).toBeNull()
  const linkedFilter = issuePanel.getByRole('button', { name: /#7.*issue con trabajo/i })
  expect(linkedFilter).toHaveTextContent('2')
  await user.click(linkedFilter)
  expect(linkedFilter).toHaveAttribute('aria-pressed', 'true')
  expect(board.getByRole('combobox', { name: 'Issue' })).toHaveValue(linked.url)
  expect(board.getByRole('button', { name: /segunda tarea/i })).toBeVisible()
  expect(board.queryByRole('button', { name: /tarea independiente/i })).toBeNull()
  await user.click(board.getByRole('button', { name: 'En curso' }))
  expect(board.queryByRole('button', { name: /primera tarea/i })).toBeNull()
  await user.click(board.getByRole('button', { name: 'Todas' }))
  await user.click(issuePanel.getByRole('button', { name: /sin issue/i }))
  expect(board.getByRole('button', { name: /tarea independiente/i })).toBeVisible()
  expect(board.queryByRole('button', { name: /segunda tarea/i })).toBeNull()
  expect(screen.getByRole('complementary', { name: 'Filtrar tareas por issue' })).toBeVisible()
  expect(board.queryByRole('button', { name: /segunda tarea/i })).toBeNull()
  await user.click(board.getByRole('button', { name: 'Quitar filtro de issue' }))
  expect(board.getByRole('button', { name: /segunda tarea/i })).toBeVisible()

  await user.click(explorer.getByRole('button', { name: /repositorio remoto/i }))
  await user.click(await screen.findByRole('button', { name: /issue sin tareas/i }))
  const forge = within(screen.getByRole('region', { name: 'Issues' }))
  await user.click(await forge.findByRole('button', { name: 'Crear tarea' }))
  expect(await screen.findByRole('form', { name: 'Nueva tarea' })).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Issue' })).toHaveValue(idle.url)
  await user.type(screen.getByLabelText('Título'), created.title)
  await user.type(screen.getByLabelText('Instrucciones'), 'Arreglarlo')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(create).toHaveBeenCalledWith(project, expect.any(String), created.title, 'Arreglarlo', { number: 8, title: idle.title, url: idle.url }))
  expect(await board.findByRole('heading', { name: created.title })).toBeVisible()
})
