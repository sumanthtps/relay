import { expect, it } from 'vitest'
import { speaksOfMemory, toRemember } from '../src/core/remember'

it.each([
  ['remember to always use playwright', 'Always use playwright', false],
  ['Remember that I live in Pune.', 'I live in Pune.', false],
  ['please remember: invoices go out on the 5th', 'Invoices go out on the 5th', false],
  ['Can you remember I prefer tabs?', 'I prefer tabs', false],
  ["don't forget to run npm test before a commit", 'Run npm test before a commit', false],
  ['Keep in mind that the port is 4100', 'The port is 4100', false],
  ['save to memory: my editor is Zed', 'My editor is Zed', false],
  ['remember in this chat to answer in Hindi', 'Answer in Hindi', true],
  ['Remember to use pnpm in this project', 'Use pnpm', true],
  ['Remember to use version 2.1 of node.js here. Now fix the login test', 'Use version 2.1 of node.js here.', false],
  ['Always write dates as 5 May. Remember this.', 'Always write dates as 5 May.', false],
  ['I use zsh, remember that', 'I use zsh', false]
])('keeps %s', (said, text, here) => { expect(toRemember(said)).toEqual({ text, here }) })

it.each(['remember when we fixed the login bug', 'Do you remember my editor?', 'remember what I said about tabs?', 'I remember using it', 'Remember this', 'write a function to remember the last page', 'remember-me checkbox is broken', '/remember to do it', 'Fix the test', 'Should the form remember it?'])('leaves %s alone', (said) => { expect(toRemember(said)).toBeNull() })

it('takes a quoted passage for "remember this"', () => {
  expect(toRemember('remember this', 'The API key rotates monthly.')).toEqual({ text: 'The API key rotates monthly.', here: false })
  expect(speaksOfMemory('Do you remember my editor?')).toBe(true)
  expect(speaksOfMemory('Fix the test')).toBe(false)
})
