import { useState } from 'react'

const defaultAISettings = {
  showAI: true, showAIAgent: true, showAIReview: true, showAICommit: true, showAIImprovements: true,
  agentModel: 'claude-sonnet-5-5', chatModel: '', summaryModel: 'claude-haiku-5-5', reviewModel: '',
  commitModel: 'claude-haiku-5-5', commitSpeed: 'normal', improvementsModel: '',
}

export function useAISettings() {
  return useState(defaultAISettings)
}
