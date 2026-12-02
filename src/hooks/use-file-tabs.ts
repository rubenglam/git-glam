import { useStoredState } from './use-stored-state.ts'

export type OpenFile = { path: string; documentation: boolean }
type FileTabs = { files: OpenFile[]; activePath: string | null }
const emptyTabs: FileTabs = { files: [], activePath: null }

export function useFileTabs(root: string | undefined) {
  const [worktrees, setWorktrees] = useStoredState('gitgraph.fileTabs', {})
  const tabs: FileTabs = (root && worktrees[root]) || emptyTabs
  const { files, activePath } = tabs

  function update(change: (tabs: FileTabs) => FileTabs) {
    if (root) setWorktrees((current: Record<string, FileTabs>) => ({ ...current, [root]: change(current[root] ?? emptyTabs) }))
  }

  function open(path: string, documentation = false) {
    update(tabs => {
      const file = { path, documentation }
      const files = tabs.files.some(existing => existing.path === path)
        ? tabs.files.map(existing => existing.path === path ? file : existing)
        : [...tabs.files, file]
      return { files, activePath: path }
    })
  }

  function activate(path: string) {
    update(tabs => ({ ...tabs, activePath: path }))
  }

  function close(path: string) {
    update(tabs => {
      const index = tabs.files.findIndex(file => file.path === path)
      const files = tabs.files.filter(file => file.path !== path)
      const activePath = tabs.activePath === path
        ? (files[index] ?? files[index - 1])?.path ?? null
        : tabs.activePath
      return { files, activePath }
    })
  }

  function closeAll() {
    update(() => emptyTabs)
  }

  function closeOthers(path: string) {
    update(tabs => {
      const file = tabs.files.find(file => file.path === path)
      return file ? { files: [file], activePath: path } : tabs
    })
  }

  function closeToRight(path: string) {
    update(tabs => {
      const index = tabs.files.findIndex(file => file.path === path)
      if (index < 0 || index === tabs.files.length - 1) return tabs
      const files = tabs.files.slice(0, index + 1)
      const activePath = files.some(file => file.path === tabs.activePath) ? tabs.activePath : path
      return { files, activePath }
    })
  }

  return { files, activeFile: files.find(file => file.path === activePath), open, activate, close, closeAll, closeOthers, closeToRight }
}
