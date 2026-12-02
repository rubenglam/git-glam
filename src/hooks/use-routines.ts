import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentRoutine } from '../types.ts'

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Saved prompts for a repository, persisted in the app data store. */
export function useRoutines(root: string) {
  const [routines, setRoutines] = useState<AgentRoutine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Writes are serialized and always build on the latest list, so quick edits never drop each other.
  const current = useRef<AgentRoutine[]>([])
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    Promise.resolve().then(() => window.gitGraph.routines.load(root)).then(items => {
      if (!live) return
      current.current = Array.isArray(items) ? items : []
      setRoutines(current.current)
    }, error => { if (live) setError(message(error)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [root])

  const update = useCallback((change: (items: AgentRoutine[]) => AgentRoutine[]) => {
    const run = queue.current.catch(() => {}).then(async () => {
      const next = change(current.current)
      await window.gitGraph.routines.save(root, next)
      current.current = next
      setRoutines(next)
    })
    queue.current = run
    return run
  }, [root])

  return { routines, loading, error, update }
}
