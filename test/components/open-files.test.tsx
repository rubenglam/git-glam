import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { OpenFiles } from '../../src/components/open-files.tsx'
import { useFileTabs } from '../../src/hooks/use-file-tabs.ts'

function Workspace({ root }: { root: string }) {
  const tabs = useFileTabs(root)
  return <>
    <button onClick={() => tabs.open('src/notes.txt')}>Abrir notas</button>
    <button onClick={() => tabs.open('README.md', true)}>Abrir documentación</button>
    <button onClick={() => tabs.open('src/config.txt')}>Abrir configuración</button>
    <OpenFiles key={root} root={root} files={tabs.files} activeFile={tabs.activeFile} onActivate={tabs.activate} onClose={tabs.close} onCloseAll={tabs.closeAll}
      onCloseOthers={tabs.closeOthers} onCloseToRight={tabs.closeToRight}/>
  </>
}

it('reuses open tabs and selects the adjacent file when closing the active tab', async () => {
  Object.assign(window, { gitGraph: {
    previewFile: vi.fn().mockImplementation(async (_root, path) => ({
      content: path === 'README.md' ? '# Documentación' : 'Notas del proyecto',
      truncated: false,
    })),
  } })
  const user = userEvent.setup()
  render(<Workspace root="/project"/>)

  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  expect(await screen.findByText('Notas del proyecto')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  expect(await screen.findByRole('heading', { name: 'Documentación' })).toBeVisible()
  expect(screen.getAllByText('README.md')).toHaveLength(1)
  const actions = screen.getByRole('group', { name: 'Acciones del archivo' })
  expect(within(actions).getByRole('button', { name: 'Abrir en Visual Studio Code' })).toBeVisible()

  const tabs = screen.getByRole('group', { name: 'Archivos abiertos' })
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  expect(screen.getByRole('group', { name: 'Archivos abiertos' })).toBe(tabs)
  expect(within(tabs).getAllByRole('button', { name: 'src/notes.txt' })).toHaveLength(1)
  await user.click(within(tabs).getByRole('button', { name: 'README.md' }))
  await user.click(within(tabs).getByRole('button', { name: 'Cerrar README.md' }))
  expect(within(tabs).getByRole('button', { name: 'src/notes.txt' })).toHaveAttribute('aria-pressed', 'true')

  await user.click(within(tabs).getByRole('button', { name: 'Cerrar src/notes.txt' }))
  expect(screen.getByText('Selecciona un archivo en el explorador para abrirlo.')).toBeVisible()
})

it('keeps the active tab independent for each worktree', async () => {
  const previewFile = vi.fn().mockResolvedValue({ content: 'Contenido', truncated: false })
  Object.assign(window, { gitGraph: { previewFile } })
  const user = userEvent.setup()
  const view = render(<Workspace root="/project"/>)
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  expect(await screen.findByText('Contenido')).toBeVisible()

  view.rerender(<Workspace root="/worktree"/>)
  expect(screen.queryByRole('group', { name: 'Archivos abiertos' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  expect(previewFile).toHaveBeenLastCalledWith('/worktree', 'README.md')

  view.rerender(<Workspace root="/project"/>)
  expect(screen.getByRole('button', { name: 'src/notes.txt' })).toHaveAttribute('aria-pressed', 'true')
  expect(previewFile).toHaveBeenLastCalledWith('/project', 'src/notes.txt')
})

it('closes all file tabs from the context menu only in the current worktree', async () => {
  Object.assign(window, { gitGraph: { previewFile: vi.fn().mockResolvedValue({ content: 'Contenido', truncated: false }) } })
  const user = userEvent.setup()
  const view = render(<Workspace root="/worktree"/>)
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))

  view.rerender(<Workspace root="/project"/>)
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  fireEvent.contextMenu(screen.getByRole('button', { name: 'src/notes.txt' }))
  await user.click(screen.getByRole('menuitem', { name: 'Cerrar todo' }))

  expect(screen.queryByRole('group', { name: 'Archivos abiertos' })).not.toBeInTheDocument()
  expect(screen.getByText('Selecciona un archivo en el explorador para abrirlo.')).toBeVisible()
  view.unmount()

  const reopened = render(<Workspace root="/project"/>)
  expect(screen.queryByRole('group', { name: 'Archivos abiertos' })).not.toBeInTheDocument()
  reopened.rerender(<Workspace root="/worktree"/>)
  expect(screen.getByRole('button', { name: 'src/notes.txt' })).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByText('Contenido')).toBeVisible()
})

it('applies each contextual close action to the tab that opened the menu', async () => {
  Object.assign(window, { gitGraph: { previewFile: vi.fn().mockResolvedValue({ content: 'Contenido', truncated: false }) } })
  const user = userEvent.setup()
  render(<Workspace root="/project"/>)
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  await user.click(screen.getByRole('button', { name: 'Abrir configuración' }))

  const tab = (name: string) => screen.getByRole('button', { name })
  const action = (name: string) => screen.getByRole('menuitem', { name })
  fireEvent.contextMenu(tab('README.md'))
  expect(tab('src/config.txt')).toHaveAttribute('aria-pressed', 'true')
  await user.click(action('Cerrar pestañas a la derecha'))
  expect(screen.queryByRole('button', { name: 'src/config.txt' })).not.toBeInTheDocument()
  expect(tab('README.md')).toHaveAttribute('aria-pressed', 'true')

  await user.click(tab('src/notes.txt'))
  await user.click(screen.getByRole('button', { name: 'Abrir configuración' }))
  await user.click(tab('src/notes.txt'))
  fireEvent.contextMenu(tab('README.md'))
  await user.click(action('Cerrar pestañas a la derecha'))
  expect(tab('src/notes.txt')).toHaveAttribute('aria-pressed', 'true')

  fireEvent.contextMenu(tab('README.md'))
  expect(action('Cerrar pestañas a la derecha')).toBeDisabled()
  await user.click(action('Cerrar pestaña'))
  expect(screen.queryByRole('button', { name: 'README.md' })).not.toBeInTheDocument()
  expect(tab('src/notes.txt')).toHaveAttribute('aria-pressed', 'true')

  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  fireEvent.contextMenu(tab('src/notes.txt'))
  await user.click(action('Cerrar las demás pestañas'))
  expect(screen.queryByRole('button', { name: 'README.md' })).not.toBeInTheDocument()
  expect(tab('src/notes.txt')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.contextMenu(tab('src/notes.txt'))
  expect(action('Cerrar las demás pestañas')).toBeDisabled()
})

it('restores open tabs and the selected preview after reopening the app', async () => {
  Object.assign(window, { gitGraph: { previewFile: vi.fn().mockResolvedValue({ content: '# Contenido', truncated: false }) } })
  const user = userEvent.setup()
  const firstSession = render(<Workspace root="/project"/>)
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  firstSession.unmount()

  const secondSession = render(<Workspace root="/project"/>)
  const tabs = screen.getByRole('group', { name: 'Archivos abiertos' })
  expect(within(tabs).getByRole('button', { name: 'src/notes.txt' })).toBeVisible()
  expect(within(tabs).getByRole('button', { name: 'README.md' })).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByRole('heading', { name: 'Contenido' })).toBeVisible()
  await user.click(within(tabs).getByRole('button', { name: 'Cerrar README.md' }))
  secondSession.unmount()

  render(<Workspace root="/project"/>)
  expect(screen.queryByRole('button', { name: 'README.md' })).toBeNull()
  expect(screen.getByRole('button', { name: 'src/notes.txt' })).toHaveAttribute('aria-pressed', 'true')
})

it('shows a partial preview and opens the complete file externally on request', async () => {
  const previewFile = vi.fn().mockResolvedValue({ content: '# Inicio del archivo', truncated: true })
  const fileAction = vi.fn().mockResolvedValue(undefined)
  Object.assign(window, { gitGraph: { previewFile, fileAction } })
  const user = userEvent.setup()
  render(<Workspace root="/project"/>)

  await user.click(screen.getByRole('button', { name: 'Abrir documentación' }))
  expect(await screen.findByText('# Inicio del archivo')).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('Vista previa parcial')
  await user.click(screen.getByRole('button', { name: 'Abrir archivo completo' }))
  expect(fileAction).toHaveBeenCalledWith('/project', 'README.md', 'open')
})

it('shows scroll arrows only when the file tabs overflow', async () => {
  Object.assign(window, { gitGraph: { previewFile: vi.fn().mockResolvedValue({ content: 'Contenido', truncated: false }) } })
  const user = userEvent.setup()
  render(<Workspace root="/project"/>)
  await user.click(screen.getByRole('button', { name: 'Abrir notas' }))
  const tabs = screen.getByRole('group', { name: 'Archivos abiertos' })
  const viewport = tabs.querySelector<HTMLDivElement>('.tab-scroll-viewport')!
  const track = tabs.querySelector<HTMLDivElement>('.tab-scroll-track')!
  const scrollBy = vi.fn()
  Object.defineProperty(tabs, 'clientWidth', { configurable: true, value: 220 })
  Object.defineProperties(viewport, {
    clientWidth: { value: 220 },
    scrollWidth: { value: 300 },
    scrollBy: { value: scrollBy },
  })
  Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 300 })
  fireEvent.scroll(viewport)

  const right = within(tabs).getByRole('button', { name: /desplazar.*derecha/i })
  expect(within(tabs).getByRole('button', { name: /desplazar.*izquierda/i })).toBeDisabled()
  await user.click(right)
  expect(scrollBy).toHaveBeenCalledWith({ left: 132, behavior: 'smooth' })
  viewport.scrollLeft = 80
  fireEvent.scroll(viewport)
  expect(right).toBeDisabled()

  const scrollbar = within(tabs).getByRole('slider', { name: 'Desplazar pestañas de archivos' })
  expect(scrollbar).toHaveValue('80')
  fireEvent.change(scrollbar, { target: { value: '55' } })
  expect(viewport.scrollLeft).toBe(55)

  vi.useFakeTimers()
  try {
    fireEvent.wheel(viewport, { deltaY: -40 })
    expect(scrollbar.parentElement).toHaveAttribute('data-wheel-scrolling', 'true')
    expect(scrollbar).toHaveValue('15')
    act(() => { vi.advanceTimersByTime(180) })
    expect(scrollbar.parentElement).toHaveAttribute('data-wheel-scrolling', 'false')
    fireEvent.wheel(viewport, { deltaY: 20 })
    fireEvent.pointerLeave(scrollbar.parentElement!)
    expect(scrollbar.parentElement).toHaveAttribute('data-wheel-scrolling', 'false')
  } finally {
    vi.useRealTimers()
  }

  Object.defineProperty(track, 'scrollWidth', { value: 200 })
  fireEvent.scroll(viewport)
  expect(right).not.toBeInTheDocument()
  expect(scrollbar).not.toBeInTheDocument()
})
