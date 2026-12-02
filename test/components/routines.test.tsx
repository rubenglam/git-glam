import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { AgentBoard } from '../../src/components/agent-board.tsx'
import type { AgentRoutine, AgentTask, TaskRoutine } from '../../src/types.ts'

const project = '/fixture/routines'

function setup(initial: AgentRoutine[] = [], existing: AgentTask[] = []) {
  const root = initial.length ? `${project}/${initial[0].id}` : project
  let stored = initial
  const save = vi.fn(async (_root: string, data: AgentRoutine[]) => { stored = data })
  const create = vi.fn(async (_root: string, id: string, title: string, prompt: string, _issue?: unknown, routine?: TaskRoutine): Promise<AgentTask> => ({
    id, title, prompt, branch: `agent/${id}`, baseBranch: 'main', baseCommit: 'abc', worktree: `/fixture/wt/${id}`,
    repoKey: 'fixture', status: 'created', createdAt: Date.now(), error: null, routine,
  }))
  Object.assign(window, { gitGraph: {
    forgeList: vi.fn().mockResolvedValue({ items: [] }),
    tasks: { list: vi.fn().mockResolvedValue(existing), create },
    routines: { load: vi.fn(async () => stored), save },
    agent: { onEvent: () => () => {} },
  } })
  const onTaskCreated = vi.fn(), onTaskLaunch = vi.fn(), onConversation = vi.fn()
  render(<AgentBoard root={root} configRoot={root} busy={false} activity={{}} onConversation={onConversation} onWorktree={() => {}} onTaskCreated={onTaskCreated} onTaskLaunch={onTaskLaunch}/>)
  return { root, save, create, onTaskCreated, onTaskLaunch, onConversation, stored: () => stored }
}

const navigation = () => within(screen.getByRole('group', { name: 'Vista de agentes' }))
const openRoutines = (user: ReturnType<typeof userEvent.setup>) => user.click(navigation().getByRole('button', { name: /rutinas/i }))

it('saves a routine, shows it read-only and runs it inside the routines section', async () => {
  const { root, save, create, onTaskCreated, onTaskLaunch, onConversation, stored } = setup()
  const user = userEvent.setup()
  await openRoutines(user)
  await user.click((await screen.findAllByRole('button', { name: 'Nueva rutina' }))[0])

  const editor = within(screen.getByRole('form', { name: 'Nueva rutina' }))
  await user.type(editor.getByRole('textbox', { name: 'Título' }), 'Revisar dependencias')
  await user.type(editor.getByLabelText('Prompt'), 'Actualiza las **dependencias** obsoletas')
  await user.click(editor.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(stored()).toMatchObject([{ title: 'Revisar dependencias', lastRunAt: null }])

  // After saving, the routine is shown read-only with its rendered prompt.
  const detail = within(await screen.findByRole('region', { name: 'Rutina Revisar dependencias' }))
  expect(screen.queryByRole('form')).toBeNull()
  expect(detail.getByText('dependencias').tagName).toBe('STRONG')
  expect(detail.getByText('Aún no se ha ejecutado.')).toBeVisible()

  await user.click(detail.getByRole('button', { name: 'Ejecutar' }))
  await waitFor(() => expect(create).toHaveBeenCalledWith(root, expect.any(String), 'Revisar dependencias', 'Actualiza las **dependencias** obsoletas', undefined, { id: stored()[0].id, title: 'Revisar dependencias' }))
  const launched: AgentTask = onTaskLaunch.mock.calls[0][0]
  expect(onTaskCreated).toHaveBeenCalled()
  // The run's chat opens in the routines section; the board is left alone.
  expect(screen.getByRole('region', { name: 'Rutinas' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Volver a la rutina' })).toBeVisible()
  await waitFor(() => expect(onConversation).toHaveBeenLastCalledWith({ root: launched.worktree, task: launched, dock: expect.any(HTMLDivElement) }))
  await waitFor(() => expect(stored()[0].lastRunAt).toEqual(expect.any(Number)))

  await user.click(screen.getByRole('button', { name: 'Volver a la rutina' }))
  const history = within(screen.getByRole('region', { name: 'Historial de ejecuciones' }))
  expect(history.getByText(launched.branch)).toBeVisible()

  await user.click(navigation().getByRole('button', { name: 'Tablero' }))
  expect(await screen.findByText('Todavía no hay tareas. Crea la primera abajo.')).toBeVisible()
})

it('lists past runs in the history and keeps them off the board', async () => {
  const routine: AgentRoutine = { id: 'weekly', title: 'Resumen semanal', prompt: 'Resume la semana', createdAt: 1, updatedAt: 1, lastRunAt: 2 }
  const runs: AgentTask[] = [1, 2].map(n => ({
    id: `run-${n}`, title: routine.title, prompt: routine.prompt, branch: `agent/resumen-${n}`, baseBranch: 'main', baseCommit: 'abc',
    worktree: `/fixture/wt/run-${n}`, repoKey: 'fixture', status: 'created', createdAt: n * 1000, error: null, routine: { id: routine.id, title: routine.title },
  }))
  setup([routine], runs)
  const user = userEvent.setup()
  expect(await screen.findByText('Todavía no hay tareas. Crea la primera abajo.')).toBeVisible()
  await openRoutines(user)
  const history = within(await screen.findByRole('region', { name: 'Historial de ejecuciones' }))
  const items = history.getAllByRole('button')
  expect(items).toHaveLength(2)
  expect(items[0]).toHaveTextContent('agent/resumen-2')
  await user.click(items[1])
  expect(screen.getByRole('heading', { name: /resumen semanal/i })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Abrir worktree' })).toBeVisible()
})

it('prefills a new task from a saved routine', async () => {
  setup([{ id: 'r1', title: 'Añadir tests', prompt: 'Cubre los módulos sin tests', createdAt: 1, updatedAt: 1, lastRunAt: null }])
  const user = userEvent.setup()
  await user.selectOptions(await screen.findByLabelText('Partir de una rutina'), 'r1')
  expect(screen.getByLabelText('Título')).toHaveValue('Añadir tests')
  expect(screen.getByLabelText('Instrucciones')).toHaveValue('Cubre los módulos sin tests')
})

it('runs an edited prompt once and reuses the saved prompt on the next run', async () => {
  const prompt = 'La reunión es el martes a las 10:00'
  const temporaryPrompt = 'La reunión es el martes a las 12:00'
  const { root, create, stored } = setup([{ id: 'meeting', title: 'Preparar reunión', prompt, createdAt: 1, updatedAt: 1, lastRunAt: null }])
  const user = userEvent.setup()
  await openRoutines(user)
  await user.click(await screen.findByRole('button', { name: 'Editar' }))
  const field = screen.getByLabelText('Prompt')
  await user.clear(field)
  await user.type(field, temporaryPrompt)
  await user.click(screen.getByRole('button', { name: 'Ejecutar solo esta vez' }))

  expect(create).toHaveBeenNthCalledWith(1, root, expect.any(String), 'Preparar reunión', temporaryPrompt, undefined, { id: 'meeting', title: 'Preparar reunión' })
  await waitFor(() => expect(stored()).toMatchObject([{ prompt, updatedAt: 1, lastRunAt: expect.any(Number) }]))
  await user.click(screen.getByRole('button', { name: 'Volver a la rutina' }))
  await user.click(screen.getByRole('button', { name: 'Ejecutar' }))
  expect(create).toHaveBeenNthCalledWith(2, root, expect.any(String), 'Preparar reunión', prompt, undefined, { id: 'meeting', title: 'Preparar reunión' })
})

it('keeps unsaved routine edits when switching sections or remounting the board', async () => {
  setup([{ id: 'r2', title: 'Limpiar código', prompt: 'Elimina código muerto', createdAt: 1, updatedAt: 1, lastRunAt: null }])
  const user = userEvent.setup()
  await openRoutines(user)
  await user.click(await screen.findByRole('button', { name: 'Editar' }))
  await user.type(screen.getByLabelText('Prompt'), ' y variables sin usar')

  await user.click(navigation().getByRole('button', { name: 'Tablero' }))
  await openRoutines(user)
  expect(await screen.findByLabelText('Prompt')).toHaveValue('Elimina código muerto y variables sin usar')

  cleanup()
  setup([{ id: 'r2', title: 'Limpiar código', prompt: 'Elimina código muerto', createdAt: 1, updatedAt: 1, lastRunAt: null }])
  expect(await screen.findByLabelText('Prompt')).toHaveValue('Elimina código muerto y variables sin usar')
  expect(screen.getByRole('button', { name: 'Ejecutar solo esta vez' })).toBeEnabled()

  // Cancelling drops the draft and returns to the read-only view.
  await user.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(screen.getByRole('region', { name: 'Rutina Limpiar código' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Editar' }))
  expect(screen.getByLabelText('Prompt')).toHaveValue('Elimina código muerto')
})
