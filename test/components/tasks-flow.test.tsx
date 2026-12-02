import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { TasksDialog } from '../../src/components/tasks-dialog.tsx'
import { AgentDialog } from '../../src/components/agent-chat.tsx'
import type { AgentTask } from '../../src/types.ts'

const task: AgentTask = { id: '12345678-1234-4234-9234-123456789abc', title: 'Corregir prueba', branch: 'agent/corregir', baseBranch: 'main', baseCommit: 'abc', worktree: '/managed/task', repoKey: 'key', prompt: 'Corrige el fallo', status: 'created', createdAt: 1, error: null }

function setupBridge() {
  const create = vi.fn().mockResolvedValue(task), send = vi.fn().mockResolvedValue('run')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  ;(window as any).gitGraph = {
    tasks: { list: vi.fn().mockResolvedValue([]), create },
    agent: { load: vi.fn().mockResolvedValue({ tabs: [] }), save: vi.fn().mockResolvedValue(undefined), send, cancel: vi.fn().mockResolvedValue(undefined), onEvent: () => () => {} },
    settings: { read: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
  }
  return { create, send }
}

it('creates a worktree task and opens it for the initial run', async () => {
  const { create } = setupBridge(), onOpen = vi.fn(), user = userEvent.setup()
  render(<TasksDialog root="/repo" onClose={() => {}} onOpen={onOpen} onShowWorktree={() => {}}/>)
  await user.type(screen.getByLabelText('Título'), task.title)
  await user.type(screen.getByLabelText('Instrucciones'), task.prompt)
  await user.click(screen.getByRole('button', { name: 'Crear tarea y comenzar' }))
  await waitFor(() => expect(create).toHaveBeenCalledWith('/repo', expect.any(String), task.title, task.prompt))
  expect(onOpen).toHaveBeenCalledWith(task, true)
})

it('opens the existing worktree without starting the agent again', async () => {
  const { create, send } = setupBridge(), onShowWorktree = vi.fn(), user = userEvent.setup()
  ;(window.gitGraph.tasks.list as ReturnType<typeof vi.fn>).mockResolvedValue([task])
  render(<TasksDialog root="/repo" onClose={() => {}} onOpen={() => {}} onShowWorktree={onShowWorktree}/>)
  await user.click(await screen.findByRole('button', { name: 'Abrir worktree de Corregir prueba' }))
  expect(onShowWorktree).toHaveBeenCalledWith(task)
  expect(create).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('starts a new task once in its worktree and does not restart it when reopened', async () => {
  const { send } = setupBridge()
  const started = vi.fn()
  const view = render(<AgentDialog root={task.worktree} task={task} startTask visible={false} onTaskStarted={started} onClose={() => {}}/>)
  await waitFor(() => expect(send).toHaveBeenCalledWith(task.worktree, expect.objectContaining({ prompt: task.prompt, mode: 'edit' })))
  expect(started).toHaveBeenCalledTimes(1)
  view.rerender(<AgentDialog root={task.worktree} task={task} startTask visible={false} onClose={() => {}}/>)
  view.rerender(<AgentDialog root={task.worktree} task={task} startTask={false} onClose={() => {}}/>)
  expect(send).toHaveBeenCalledTimes(1)
})

it('offers the saved instruction as a draft when an unstarted task is reopened', async () => {
  const { send } = setupBridge()
  render(<AgentDialog root={task.worktree} task={task} onClose={() => {}}/>)
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Mensaje al agente' })).toHaveValue(task.prompt))
  expect(send).not.toHaveBeenCalled()
})
