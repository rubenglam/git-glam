import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { AgentDialog } from '../../src/components/agent-chat.tsx'
import type { AgentEvent } from '../../src/types.ts'

it('continues receiving a response while the dialog is hidden', async () => {
  let listener: (id: string, event: AgentEvent) => void = () => {}
  let runId = ''
  const cancel = vi.fn().mockResolvedValue(undefined)
  const continueRun = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  ;(window as any).gitGraph = {
    agent: {
      load: vi.fn().mockResolvedValue({ tabs: [] }), save: vi.fn().mockResolvedValue(undefined), cancel, continue: continueRun,
      onEvent: (callback: typeof listener) => { listener = callback; return () => {} },
      send: vi.fn(async (_root, request) => { runId = request.id; return runId }),
    },
    settings: { read: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
  }
  const user = userEvent.setup()
  const onClose = vi.fn()
  const view = render(<AgentDialog root="/repo" onClose={onClose}/>)
  await waitFor(() => expect(window.gitGraph.agent.load).toHaveBeenCalled())
  await user.type(screen.getByRole('textbox', { name: 'Mensaje al agente' }), 'Analiza el proyecto')
  await user.click(screen.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(runId).not.toBe(''))
  view.rerender(<AgentDialog root="/repo" onClose={onClose} visible={false}/>)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(cancel).not.toHaveBeenCalled()
  act(() => { listener(runId, { type: 'delta', text: 'Trabajo terminado' }); listener(runId, { type: 'done', text: 'Trabajo terminado' }) })
  view.rerender(<AgentDialog root="/repo" onClose={onClose} visible/>)
  expect(screen.getByText('Trabajo terminado')).toBeInTheDocument()
  expect(cancel).not.toHaveBeenCalled()
  await user.type(screen.getByRole('textbox', { name: 'Mensaje al agente' }), 'Otra pregunta')
  await user.click(screen.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(continueRun).toHaveBeenCalledWith(runId, 'Otra pregunta'))
  expect(window.gitGraph.agent.send).toHaveBeenCalledTimes(1)
  act(() => listener(runId, { type: 'done', text: 'Segunda respuesta' }))
  expect(screen.getByText('Segunda respuesta')).toBeInTheDocument()
})

it('shows a permission request and sends the chosen decision', async () => {
  let listener: (id: string, event: AgentEvent) => void = () => {}
  let runId = ''
  const permission = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  ;(window as any).gitGraph = {
    agent: {
      load: vi.fn().mockResolvedValue({ tabs: [] }), save: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined), permission,
      onEvent: (callback: typeof listener) => { listener = callback; return () => {} },
      send: vi.fn(async (_root, request) => { runId = request.id; return runId }),
    },
    settings: { read: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
  }
  const user = userEvent.setup()
  const onClose = () => {}
  const view = render(<AgentDialog root="/repo" onClose={onClose}/>)
  await user.type(screen.getByRole('textbox', { name: 'Mensaje al agente' }), 'Ejecuta las pruebas')
  await user.click(screen.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(runId).not.toBe(''))
  view.rerender(<AgentDialog root="/repo" onClose={onClose} visible={false}/>)
  act(() => listener(runId, { type: 'permission', requestId: 'req-1', tool: 'Bash', input: { command: 'pnpm test' } }))
  view.rerender(<AgentDialog root="/repo" onClose={onClose} visible/>)
  expect(screen.getByRole('group', { name: 'Permiso para Bash' })).toHaveTextContent('pnpm test')
  expect(screen.getByText(/Esperando aprobación ·/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Denegar' }))
  await waitFor(() => expect(permission).toHaveBeenCalledWith(runId, 'req-1', false, false))
  expect(screen.queryByRole('group', { name: 'Permiso para Bash' })).not.toBeInTheDocument()
  let finish!: () => void
  permission.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  act(() => listener(runId, { type: 'permission', requestId: 'req-2', tool: 'Bash', input: { command: 'pnpm test' } }))
  await user.click(screen.getByRole('button', { name: 'Permitir' }))
  await waitFor(() => expect(permission).toHaveBeenCalledWith(runId, 'req-2', true, false))
  expect(screen.getByRole('button', { name: 'Permitir' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Denegar' })).toBeDisabled()
  await act(async () => finish())
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Permiso para Bash' })).not.toBeInTheDocument())
  act(() => listener(runId, { type: 'permission', requestId: 'req-3', tool: 'Bash', input: { command: 'pnpm test' } }))
  await user.click(screen.getByRole('button', { name: 'Permitir en esta sesión' }))
  await waitFor(() => expect(permission).toHaveBeenCalledWith(runId, 'req-3', true, true))
  act(() => listener(runId, { type: 'permissionAutoAllowed', tool: 'Bash', input: { command: 'pnpm test' } }))
  expect(screen.getByText('Permitido automáticamente en esta sesión: Bash')).toBeInTheDocument()
})

it('uses a separate saved default for new conversations in each project', async () => {
  const saved: Record<string, any> = {}
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  ;(window as any).gitGraph = {
    agent: {
      load: vi.fn(async root => saved[root] || { tabs: [] }),
      save: vi.fn(async (root, data) => { saved[root] = data }),
      cancel: vi.fn().mockResolvedValue(undefined), onEvent: () => () => {},
    },
    settings: { read: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
  }
  const user = userEvent.setup()
  const first = render(<AgentDialog root="/project-a" onClose={() => {}}/>)
  const projectDefault = screen.getByRole('combobox', { name: 'Permisos predeterminados del proyecto' })
  await waitFor(() => expect(projectDefault).toBeEnabled())
  await user.selectOptions(projectDefault, 'edit')
  // Changing the project default does not change the current conversation.
  expect(screen.getByRole('button', { name: 'Permisos' })).toHaveTextContent('Solo lectura')
  await user.click(screen.getByRole('button', { name: 'Nueva conversación' }))
  expect(screen.getByRole('button', { name: 'Permisos' })).toHaveTextContent('Edición')
  first.unmount()
  await waitFor(() => expect(saved['/project-a']?.defaultMode).toBe('edit'))
  const second = render(<AgentDialog root="/project-b" onClose={() => {}}/>)
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Permisos predeterminados del proyecto' })).toBeEnabled())
  expect(screen.getByRole('combobox', { name: 'Permisos predeterminados del proyecto' })).toHaveValue('read')
  second.unmount()
  render(<AgentDialog root="/project-a" onClose={() => {}}/>)
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Permisos predeterminados del proyecto' })).toHaveValue('edit'))
})

it('stores exact project commands and passes them to the commands profile', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  const send = vi.fn().mockResolvedValue('run')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  ;(window as any).gitGraph = {
    agent: { load: vi.fn().mockResolvedValue({ tabs: [] }), save, send, cancel: vi.fn().mockResolvedValue(undefined), onEvent: () => () => {} },
    settings: { read: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
  }
  const user = userEvent.setup()
  const view = render(<AgentDialog root="/project" onClose={() => {}}/>)
  const projectDefault = screen.getByRole('combobox', { name: 'Permisos predeterminados del proyecto' })
  await waitFor(() => expect(projectDefault).toBeEnabled())
  await user.selectOptions(projectDefault, 'edit_commands')
  await user.click(screen.getByText('Comandos autorizados del proyecto (0)'))
  await user.type(screen.getByRole('textbox', { name: 'Comandos autorizados del proyecto' }), 'pnpm test\npnpm lint')
  await user.click(screen.getByRole('button', { name: 'Guardar comandos' }))
  await waitFor(() => expect(screen.getByText('Comandos autorizados del proyecto (2)')).toBeInTheDocument())
  await user.click(screen.getByRole('button', { name: 'Nueva conversación' }))
  expect(screen.getByRole('button', { name: 'Permisos' })).toHaveTextContent('Edición y comandos')
  await user.type(screen.getByRole('textbox', { name: 'Mensaje al agente' }), 'Comprueba los cambios')
  await user.click(screen.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(send).toHaveBeenCalledWith('/project', expect.objectContaining({ mode: 'edit_commands', allowedCommands: ['pnpm test', 'pnpm lint'] })))
  view.unmount()
  expect(save).toHaveBeenLastCalledWith('/project', expect.objectContaining({ defaultMode: 'edit_commands', allowedCommands: ['pnpm test', 'pnpm lint'] }))
})


it('shows project conversations in the sidebar and the selected detail in the dock', async () => {
  const rail = document.createElement('aside')
  const dock = document.createElement('main')
  document.body.append(rail, dock)
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  ;(window as any).gitGraph = {
    agent: { load: vi.fn().mockResolvedValue({ tabs: [{ id: 'one', title: 'Primera', messages: [{ role: 'user', text: 'Detalle de primera' }] }, { id: 'two', title: 'Segunda', messages: [{ role: 'user', text: 'Detalle de segunda' }] }] }), save: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined), onEvent: () => () => {} },
    settings: { read: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
  }
  const user = userEvent.setup()
  const view = render(<AgentDialog root="/sidebar" onClose={() => {}} dock={dock} rail={rail}/>)
  await user.click(await within(rail).findByRole('tab', { name: 'Segunda' }))
  expect(within(dock).getByText('Detalle de segunda')).toBeVisible()
  expect(within(dock).queryByText('Detalle de primera')).toBeNull()
  await user.click(within(rail).getByRole('button', { name: 'Nueva conversación' }))
  expect(within(rail).getByRole('tab', { name: 'Nueva conversación' })).toHaveAttribute('aria-selected', 'true')
  view.unmount()
  rail.remove()
  dock.remove()
})
