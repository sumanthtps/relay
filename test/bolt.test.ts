import { describe, expect, it } from 'vitest'
import { habits, reminder, route, searchWords } from '../src/shared/bolt'
import { parseEntry } from '../src/shared/dia-day'

const projects = [{ id: 's', name: 'shop-site' }, { id: 'n', name: 'notes' }, { id: 'p', name: 'Payments API' }]
const known = habits([{ projectId: 's', title: 'Slow checkout' }, { projectId: 's', title: 'Checkout total is wrong' }, { projectId: 's', title: 'Coupon codes' }, { projectId: null, title: 'Coupon ideas' }, { projectId: 's', title: 'Coupon again' }])
const go = (text: string, picks?: Record<number, string>) => route(text, projects, known, picks).map((j) => `${j.kind}:${j.place}`)

describe('where a message goes', () => {
  it('starts a chat when nothing matches', () => {
    expect(go('Plan four days in Goa')).toEqual(['chat:chat'])
    expect(go('   ')).toEqual([])
  })
  it('finds a project by name, however it is written', () => {
    expect(go('fix the footer in Shop site')).toEqual(['project:s'])
    expect(go('why is payments-api slow?')).toEqual(['project:p'])
    expect(go('workshop-site is something else')).toEqual(['chat:chat'])
  })
  it('needs more than an everyday word to pick a project', () => {
    expect(go('take notes while I talk')).toEqual(['chat:chat'])
    expect(go('add search in notes')).toEqual(['project:n'])
    expect(go('open the notes project')).toEqual(['project:n'])
    expect(go('look for typos in notes from yesterday')).toEqual(['chat:chat'])
  })
  it('uses words that belong to one project only', () => {
    const [job] = route('Fix the slow checkout page', projects, known)
    expect(job).toMatchObject({ place: 's', word: 'checkout', at: 13 })
    expect(go('Write coupon text')).toEqual(['chat:chat'])
  })
  it('sends pull request links to Code review, and other links to a chat', () => {
    expect(go('Look at https://github.com/acme/shop-site/pull/214')).toEqual(['review:review'])
    expect(go('Read https://example.com/shop')).toEqual(['chat:chat'])
    expect(go('Compare https://example.com/a with https://github.com/acme/shop/pull/2')).toEqual(['chat:chat'])
  })
  it('knows reminders, this Mac and files', () => {
    expect(go('remind me to call the bank at 5')).toEqual(['task:dia'])
    expect(go('Open Figma and export the icons')).toEqual(['mac:dia'])
    expect(go('Open a bank account, what do I need?')).toEqual(['chat:chat'])
    expect(go('Find the budget slides')).toEqual(['find:taxila'])
    expect(go('Find a cheap flight')).toEqual(['chat:chat'])
  })
  it('starts Linear tickets in the likeliest project', () => {
    const link = 'https://linear.app/acme/issue/eng-42/'
    const at = (text: string, picks = {}, teams = {}) => route(text, projects, known, picks, teams).map((j) => `${j.kind}:${j.place}:${j.word}`)
    expect(at(`${link}totals-in-payments-api`)).toEqual([`ticket:p:${link}totals-in-payments-api`])
    expect(at(`${link}slow-checkout`)).toEqual([`ticket:s:${link}slow-checkout`])
    expect(at(`${link}slow-checkout`, {}, { 'acme/ENG': 'n' })[0]).toMatch(/^ticket:n:/)
    expect(at(`Do ${link}x.`)[0]).toBe(`ticket:s:${link}x`)
    expect(at(link, { 0: 'p' })[0]).toMatch(/^ticket:p:/)
    expect(at(link, { 0: 'chat' })).toEqual(['chat:chat:'])
    expect(route(link, [], new Map())[0]).toMatchObject({ kind: 'ticket', place: 'open' })
    expect(at('https://linear.app/acme/project/checkout-1')[0]).not.toMatch(/^ticket/)
    expect(at(`${link} and also remind me to call the bank`)).toHaveLength(2)
  })
  it('forks only when each part names its own place', () => {
    expect(go('Fix the checkout page and also remind me to call the bank')).toEqual(['project:s', 'task:dia'])
    expect(go('Fix the checkout page and also the footer')).toEqual(['project:s'])
    expect(go('Fix the checkout page and also the checkout button')).toEqual(['project:s'])
    expect(go('Explain tides and also remind me to swim')).toEqual(['task:dia'])
    expect(go('Fix the checkout\nremind me to call the bank')).toEqual(['project:s', 'task:dia'])
    expect(go('Fix the checkout\n- it hangs\n- remind me why')).toHaveLength(1)
  })
  it('keeps each part and the place of its word', () => {
    const text = 'Fix the checkout page and also remind me to call the bank'
    const jobs = route(text, projects, known)
    expect(jobs.map((j) => j.text)).toEqual(['Fix the checkout page', 'remind me to call the bank'])
    for (const j of jobs) expect(text.slice(j.at, j.at + j.word.length)).toBe(j.word)
  })
  it('lets a choice win, and leaves commands in a chat', () => {
    expect(go('Fix the checkout page', { 0: 'n' })).toEqual(['project:n'])
    expect(go('Fix the checkout page', { 0: 'chat' })).toEqual(['chat:chat'])
    expect(go('/review shop-site')).toEqual(['chat:chat'])
  })
  it('turns a reminder into a dated task', () => {
    const now = new Date(2026, 11, 24, 9).getTime()
    expect(parseEntry(reminder('Please remind me to call the bank at 5'), now)).toMatchObject({ title: 'Call the bank', due: new Date(2026, 11, 24, 17).getTime() })
    expect(reminder('Remind me')).toBe('Remind me')
    expect(reminder('Tomorrow remind me to pay rent')).toContain('pay rent')
  })
  it('searches for the words that matter', () => {
    expect(searchWords('Where are the budget slides I made?')).toBe('budget')
    expect(searchWords('Find my Goa trip pdf')).toBe('Goa trip')
  })
})
