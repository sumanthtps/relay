import { expect, test } from 'vitest'
import { withContext } from '../src/core/chat'
import { joinQuote, joinQuotes, splitQuotes } from '../src/shared/quotes'

test('one quote reads as before', () => {
  expect(withContext('Why?', 'A line\nand more')).toBe('About this excerpt (quoted from the conversation):\n> A line\n> and more\n\nWhy?')
})
test('each quote keeps its own question, in order', () => {
  const sent = joinQuotes([joinQuote({ text: 'Plan A costs ₹7', ask: 'Is that per unit? ' }), 'Plan B\nis new', joinQuote({ text: 'Plan C', ask: '' })])!
  expect(splitQuotes(sent)).toEqual([{ text: 'Plan A costs ₹7', ask: 'Is that per unit?' }, { text: 'Plan B\nis new', ask: '' }, { text: 'Plan C', ask: '' }])
  const text = withContext('Be brief', sent)
  expect(text).toContain('1.\n> Plan A costs ₹7\nQuestion 1: Is that per unit?')
  expect(text).toContain('2.\n> Plan B\n> is new')
  expect(text).toContain('Answer each question separately')
  expect(text.endsWith('Be brief')).toBe(true)
  expect(joinQuotes([])).toBeNull()
})
