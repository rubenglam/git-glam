import { useState } from 'react'
import type { DiffState } from '../types.ts'

// State shared by repository navigation, history and the changes panel.
export function useRepo() {
  const [repo, setRepo] = useState<any>(null)
  const [selected, setSelected] = useState<any>(null)
  const [selectedChange, setSelectedChange] = useState<any>(null)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [filter, setFilter] = useState('all')
  const [showRemote, setShowRemote] = useState(true)
  const [diff, setDiff] = useState<DiffState>({ text: '' })
  return { repo, setRepo, selected, setSelected, selectedChange, setSelectedChange,
    query, setQuery, searchOpen, setSearchOpen, filter, setFilter, showRemote, setShowRemote, diff, setDiff }
}
