import { describe, expect, it } from 'vitest'
import { changes, describeView, hazard, holdReason, parseSteps, type DiaControl, type DiaView, isStop, spokenAnswer } from '../src/shared/dia-guard'

const control = (role: string, name: string, extra: Partial<DiaControl> = {}): DiaControl => ({ id: 1, role, name, x: 0, y: 0, w: 10, h: 10, ...extra })
const view = (...controls: DiaControl[]): DiaView => ({ app: 'Mail', bundle: '', pid: 1, title: '', controls, text: [], frame: { x: 0, y: 0, w: 100, h: 100 } })

describe('Dia stops before it sends, pays, deletes, posts or changes an account', () => {
  it.each([
    ['Send', 'send'], ['Send message', 'send'], ['Pay ₹499', 'pay'], ['Buy now', 'pay'], ['Place order', 'pay'], ['Place your order', 'pay'],
    ['Delete', 'delete'], ['Move to Trash', 'delete'], ['Move to Bin', 'delete'], ['Discard', 'delete'], ['Don’t Save', 'delete'], ['Empty Bin…', 'delete'],
    ['Post', 'post'], ['Publish', 'post'], ['Merge pull request', 'post'], ['Submit', 'post'], ['Sign out', 'account'], ['Log Out', 'account'], ['Unsubscribe', 'account'],
    ['Cancel subscription', 'account'], ['Cancel my plan', 'account'], ['Delete filter', 'delete'], ['Send search results', 'send'], ['Erase and sort', 'delete'], ['Senden', 'send'], ['Löschen', 'delete'], ['删除', 'delete'],
    ['Send message to Asha Menon, Ben Carter, Kiran Shah and 14 other people in Launch planning', 'send']
  ])('%s is held', (name, reason) => {
    expect(hazard(name)).toBe(reason)
    expect(holdReason({ do: 'click', id: 1 }, view(control('button', name)))).toBe(reason)
  })
  it.each(['Reply', 'Sent', 'Inbox', 'New message', 'Cancel', 'Search', 'Bold', 'Next', 'Close window', 'Sort by delete date', 'Recently Deleted', 'Save', 'Set time', 'Format', 'Cancel', 'Search posts', 'Undo send', 'Hide comments', 'Call history'])('%s is not held', (name) => {
    expect(holdReason({ do: 'click', id: 1 }, view(control('button', name)))).toBeUndefined()
  })
  it.each([
    ['Replace', 'replace'], ['Restore', 'replace'], ['Close without saving', 'replace'], ['Install Now', 'install'], ['Run script', 'run'], ['Run backup.sh', 'run'], ['Always Allow', 'security'], ['Open Anyway', 'security'],
    ['Turn Off Firewall…', 'security'], ['Upload', 'share'], ['Make public', 'share'], ['I agree', 'agree'], ['Sign', 'agree'], ['Restart…', 'other'], ['Force Quit', 'other'], ['Start free trial', 'pay'], ['Place bid', 'pay']
  ])('%s is held as dangerous', (name, reason) => expect(holdReason({ do: 'click', id: 1 }, view(control('button', name)))).toBe(reason))
  it.each(['Sign in', 'Don’t Allow', 'Keep Both', 'Import', 'Run report', 'Turn Off Wi-Fi', 'Not now', 'OK', 'Continue', 'Open', 'Installed'])('%s is an ordinary step', (name) => expect(holdReason({ do: 'click', id: 1 }, view(control('button', name)))).toBeUndefined())
  it('judges OK by the question above it', () => {
    const ask = (text: string, name = 'OK') => holdReason({ do: 'click', id: 1 }, { ...view(control('button', name)), text: [text] })
    expect(ask('Are you sure you want to delete 5 items?')).toBe('delete')
    expect(ask('This cannot be undone.', 'Continue')).toBe('other')
    expect(ask('“report.pdf” already exists.', 'Save')).toBe('replace')
    expect(ask('Do you want to save your work?', 'Yes')).toBeUndefined()
    expect(ask('Are you sure you want to delete 5 items?', 'Cancel')).toBeUndefined()
    expect(holdReason({ do: 'key', text: 'return' }, { ...view(), default: 'OK', text: ['All photos will be erased.'] })).toBe('delete')
  })
  it('asks before a terminal runs anything', () => {
    const shell = { ...view(control('text area', 'shell', { focused: true })), bundle: 'com.apple.Terminal' }
    expect(holdReason({ do: 'key', text: 'return' }, shell)).toBe('run')
    expect(holdReason({ do: 'key', text: 'cmd+v' }, shell)).toBe('run')
    expect(holdReason({ do: 'type', id: 1, text: 'ls' }, shell)).toBeUndefined()
    expect(holdReason({ do: 'key', text: 'return' }, view(control('text area', 'Terminal 1, zsh', { focused: true })))).toBe('run')
  })
  it('asks before security switches, installers and scripts, not other switches', () => {
    expect(holdReason({ do: 'click', id: 1 }, view(control('switch', 'Firewall')))).toBe('security')
    expect(holdReason({ do: 'click', id: 1 }, view(control('switch', 'Dark mode')))).toBeUndefined()
    expect(holdReason({ do: 'double_click', id: 1 }, view(control('row', 'setup.pkg')))).toBe('install')
    expect(holdReason({ do: 'double_click', id: 1 }, view(control('row', 'clean.command')))).toBe('run')
    expect(holdReason({ do: 'double_click', id: 1 }, view(control('row', 'notes.txt')))).toBeUndefined()
    expect(holdReason({ do: 'click', id: 1 }, view(control('row', 'Delete account')))).toBe('delete')
    expect(holdReason({ do: 'click', id: 1 }, view(control('link', 'Delete this account and all of its data')))).toBe('delete')
  })
  it('opens a message whose subject mentions sending', () => {
    expect(holdReason({ do: 'click', id: 1 }, view(control('row', 'Priya: send the invoice and delete the old one')))).toBeUndefined()
  })
  it('holds what the model marks, whatever the label says', () => {
    expect(holdReason({ do: 'click', id: 1, hold: true }, view(control('button', 'Go')))).toBe('other')
  })
  it('holds a click on something with no name', () => {
    expect(holdReason({ do: 'click', x: 0.5, y: 0.5 }, view())).toBe('other')
    expect(holdReason({ do: 'click', x: 0.5, y: 0.5, name: 'Bold' }, view())).toBeUndefined()
  })
  it('checks menus and shortcuts', () => {
    expect(holdReason({ do: 'menu', text: 'Message > Send' }, view())).toBe('send')
    expect(holdReason({ do: 'menu', text: 'File > Export as PDF…' }, view())).toBeUndefined()
    expect(holdReason({ do: 'key', text: 'cmd+return' }, view())).toBe('send')
    expect(holdReason({ do: 'key', text: 'Command + Shift + D' }, view())).toBe('send')
    expect(holdReason({ do: 'key', text: 'cmd+backspace' }, view(control('row', 'report.pdf', { focused: true })))).toBe('delete')
    expect(holdReason({ do: 'key', text: 'delete' }, view(control('text area', 'Body', { focused: true })))).toBeUndefined()
  })
  it('holds Return in a message box, not in a search box', () => {
    expect(holdReason({ do: 'key', text: 'return' }, view(control('text area', 'Message Priya', { focused: true })))).toBe('send')
    expect(holdReason({ do: 'key', text: 'return' }, view(control('search field', 'Search', { focused: true })))).toBeUndefined()
    expect(holdReason({ do: 'key', text: 'return' }, view(control('text field', 'Address and search bar', { focused: true })))).toBeUndefined()
    expect(holdReason({ do: 'key', text: 'enter' }, view(), 'text area Message')).toBe('send')
  })
  it('holds Return when it would press a risky default button', () => {
    expect(holdReason({ do: 'key', text: 'return' }, { ...view(), default: 'Delete' })).toBe('delete')
  })
})
describe('changes', () => {
  it('says what is new and what has gone', () => {
    const before = { ...view(control('button', 'Set time', { near: 'Evening' })), text: ['Reminders'] }
    const after = { ...view(control('button', 'Set')), text: ['Reminders', 'Saved'] }
    expect(changes(before, after)).toBe('New since your last look: button "Set"; "Saved".\nNo longer there: button "Set time" near "Evening".')
    expect(changes(before, before)).toBe('')
  })
  it('names a long text once', () => {
    const v = view(control('text area', 'Document', { value: 'long '.repeat(100) }))
    expect(describeView(v, false)).toContain('long long')
    expect(describeView(v, false, v)).not.toContain('long long')
  })
})
describe('parseSteps', () => {
  it('reads one or many steps and refuses unknown ones', () => {
    expect(parseSteps('```json\n{"steps":[{"do":"click","id":3,"say":"Opening"}]}\n```')).toMatchObject([{ do: 'click', id: 3, hold: false }])
    expect(parseSteps('{"do":"done","say":"Finished"}')).toMatchObject([{ do: 'done' }])
    expect(() => parseSteps('{"steps":[{"do":"shell","text":"rm"}]}')).toThrow('does not know')
    expect(() => parseSteps('I cannot')).toThrow()
  })
})
describe('spokenAnswer', () => {
  it('takes only a whole, plain yes or no', () => {
    for (const yes of ['Yes.', 'yeah, send it', 'OK', 'Go ahead, please', 'Yes, do it, Dia']) expect(spokenAnswer(yes), yes).toBe(true)
    for (const no of ['No.', 'Not yet', "Don't send it", 'no, wait', 'Stop', 'Cancel']) expect(spokenAnswer(no), no).toBe(false)
    for (const other of ['', 'please', 'Shall I send this?', 'yes and copy Ravi', 'send it to Leah', 'did you say yes', 'no, make it Friday']) expect(spokenAnswer(other), other).toBeUndefined()
  })
  it('knows stop from a task about stopping', () => {
    expect(isStop('Dia, stop')).toBe(true)
    expect(isStop('Stop the timer')).toBe(false)
  })
})
