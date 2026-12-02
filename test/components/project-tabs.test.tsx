import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ProjectTabs } from '../../src/components/project-tabs.tsx'

function projectTabsProps() {
  const visibleProject = { path: '/fixture/visible', folderId: 'work' }
  const hiddenProject = { path: '/fixture/guardado', folderId: 'work' }
  return {
    projects: [visibleProject],
    savedProjects: [visibleProject, hiddenProject],
    folders: [{ id: 'work', name: 'Trabajo' }],
    groupTabs: true,
    showUngroupedLabel: false,
    tabLabelWidth: 220,
    statuses: {},
    activeProject: visibleProject.path,
    defaultProject: null,
    showProjects: false,
    loadingProject: null,
    refreshingProject: null,
    busy: false,
    onProjects: vi.fn(),
    onOpen: vi.fn(),
    onAdd: vi.fn(),
    onReorder: vi.fn(),
    onReorderFolders: vi.fn(),
    onMoveTab: vi.fn(),
    onSaveAppearance: vi.fn(),
    onHideFolder: vi.fn(),
    onClose: vi.fn(),
  }
}

it('lists every saved project in the sidebar and uses the plus button to add a new one', async () => {
  const user = userEvent.setup()
  const props = projectTabsProps()
  render(<ProjectTabs {...props}/>)

  const trigger = screen.getByRole('button', { name: 'Proyectos' })
  await user.click(trigger)
  const sidebar = screen.getByRole('navigation', { name: 'Cambiar de proyecto' })
  const folder = within(sidebar).getByRole('group', { name: 'Carpeta Trabajo' })
  const saved = within(folder).getByRole('button', { name: 'guardado' })

  await user.click(saved)
  expect(props.onOpen).toHaveBeenCalledWith('/fixture/guardado')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')

  await user.click(trigger)
  await user.click(screen.getByRole('button', { name: 'Añadir proyecto' }))
  expect(props.onAdd).toHaveBeenCalledOnce()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

it('keeps hidden projects in the plus menu when tabs are at the top', async () => {
  const user = userEvent.setup()
  const props = projectTabsProps()
  render(<ProjectTabs {...props} onTop/>)

  const tabs = screen.getByRole('navigation', { name: 'Proyectos' })
  expect(within(tabs).getByRole('button', { name: 'visible' })).toBeVisible()
  expect(within(tabs).queryByRole('button', { name: 'guardado' })).toBeNull()
  await user.click(within(tabs).getByRole('button', { name: 'Añadir proyecto' }))
  await user.click(within(tabs).getByRole('menuitem', { name: 'guardado' }))
  expect(props.onOpen).toHaveBeenCalledWith('/fixture/guardado')
  expect(props.onAdd).not.toHaveBeenCalled()
})
