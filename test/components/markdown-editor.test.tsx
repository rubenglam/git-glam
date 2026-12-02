import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it } from 'vitest'
import { MarkdownEditor, prefixLines, wrapSelection } from '../../src/components/markdown-editor.tsx'

it('wraps and unwraps inline formatting around the selection', () => {
  const bold = wrapSelection('hola mundo', { start: 5, end: 10 }, '**')
  expect(bold).toEqual({ text: 'hola **mundo**', selection: { start: 7, end: 12 } })
  expect(wrapSelection(bold.text, bold.selection, '**').text).toBe('hola mundo')
  expect(wrapSelection('', { start: 0, end: 0 }, '`', '`', 'código')).toEqual({ text: '`código`', selection: { start: 1, end: 7 } })
})

it('toggles line prefixes on every selected line', () => {
  const list = prefixLines('uno\ndos\ntres', { start: 1, end: 6 }, () => '- ', /^[-*] /)
  expect(list.text).toBe('- uno\n- dos\ntres')
  expect(prefixLines(list.text, list.selection, () => '- ', /^[-*] /).text).toBe('uno\ndos\ntres')
  expect(prefixLines('a\nb', { start: 0, end: 3 }, i => `${i + 1}. `, /^\d+\. /).text).toBe('1. a\n2. b')
})

function Harness() {
  const [value, setValue] = useState('')
  return <div className="agent-board"><MarkdownEditor label="Prompt" value={value} onChange={setValue}/></div>
}

it('formats with the toolbar and shortcuts and renders a preview', async () => {
  const user = userEvent.setup()
  render(<Harness/>)
  const area = screen.getByLabelText('Prompt')
  await user.click(area)
  await user.click(screen.getByRole('button', { name: 'Negrita' }))
  expect(area).toHaveValue('**texto**')
  await user.keyboard('importante')
  expect(area).toHaveValue('**importante**')
  await user.keyboard('{End}{Enter}{Control>}i{/Control}')
  expect(area).toHaveValue('**importante**\n_texto_')

  await user.click(screen.getByRole('button', { name: 'Vista previa' }))
  expect(screen.getByText('importante').tagName).toBe('STRONG')
  expect(screen.getByText('texto').tagName).toBe('EM')
  await user.click(screen.getByRole('button', { name: 'Escribir' }))
  expect(screen.getByLabelText('Prompt')).toHaveValue('**importante**\n_texto_')
})
