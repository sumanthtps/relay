import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Archive, ArrowUpRight, Check, Circle, Clock3, ListChecks, Pencil, Pin, Plus, RotateCcw, Sunrise, X } from 'lucide-react'
import { dateKey, taskPriorities, taskPriority, type DiaItem, type TaskEdit, type TaskStatusChange } from '../../shared/dia'
import { api, safe } from './store'
import { Empty, SearchInput, matches, openDiaLink, sourceName, time } from './DiaDailyTools'

const statuses = ['open', 'snoozed', 'done', 'archived'] as const
const titleCase = (value: string) => value[0].toUpperCase() + value.slice(1)
const dateValue = (due?: number) => due === undefined ? '' : dateKey(new Date(due))
const tomorrowMorning = (morning: string) => {
  const date = new Date()
  date.setDate(date.getDate() + 1)
  const [hours, minutes] = morning.split(':').map(Number)
  return date.setHours(hours, minutes, 0, 0)
}

function TaskFields({ item, submit, close, adding, initialTitle }: {
  item?: DiaItem
  submit: (patch: TaskEdit & { title: string }) => Promise<unknown>
  close: () => void
  adding?: boolean
  initialTitle?: string
}) {
  const [busy, setBusy] = useState(false)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const title = String(fields.get('title')).trim()
    const due = String(fields.get('due') || '')
    const tags = String(fields.get('tags') || '').split(',').map((tag) => tag.trim()).filter(Boolean)
    if (!title || tags.length > 12 || tags.some((tag) => tag.length > 40)) {
      const input = event.currentTarget.elements.namedItem(title ? 'tags' : 'title') as HTMLInputElement
      input.setCustomValidity(title ? 'Use up to 12 tags of 40 characters each.' : 'Enter a task title.')
      input.reportValidity()
      return
    }
    setBusy(true)
    try {
      const result = await submit({
        title,
        detail: String(fields.get('detail')).trim(),
        due: due === dateValue(item?.due) ? undefined : due ? new Date(due + 'T23:59:59').getTime() : null,
        priority: fields.get('priority') as TaskEdit['priority'],
        tags,
        estimate: fields.get('estimate') ? Number(fields.get('estimate')) : null
      })
      if (result) close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="dd-editor" onSubmit={save}>
      <div className="dd-fields">
        <label className="dd-span">Task title
          <input name="title" required maxLength={500} defaultValue={item?.title ?? initialTitle}
            onChange={(event) => event.target.setCustomValidity('')} readOnly={!!item && item.source !== 'Manual'} />
        </label>
        <label className="dd-span">Task notes
          <textarea name="detail" maxLength={10000} rows={3} defaultValue={item?.detail} />
        </label>
        <label>Due date <input name="due" type="date" defaultValue={dateValue(item?.due)} /></label>
        <label>Priority
          <select name="priority" aria-label="Task priority" defaultValue={item ? taskPriority(item) : 'normal'}>
            {taskPriorities.map((priority) => <option key={priority} value={priority}>{titleCase(priority)}</option>)}
          </select>
        </label>
        <label>Tags <input name="tags" placeholder="Design, release" maxLength={504} defaultValue={item?.tags?.join(', ')}
          onChange={(event) => event.target.setCustomValidity('')} /></label>
        <label>Estimate in minutes <input name="estimate" type="number" min={1} max={1440} defaultValue={item?.estimate} /></label>
      </div>
      <div className="dd-actions">
        <button className="btn pr" disabled={busy}>{adding ? 'Create task' : 'Save task'}</button>
        <button type="button" className="btn gh" onClick={close}>Cancel</button>
      </div>
    </form>
  )
}

function TaskRow({ item, change, openFilter, toggle, selected, bulk, morning, highlighted }: {
  item: DiaItem
  change: (items: DiaItem[], status: DiaItem['status'], until?: number) => void
  openFilter: (tag: string) => void
  toggle: () => void
  selected: boolean
  bulk: boolean
  morning: string
  highlighted: boolean
}) {
  const [editing, edit] = useState(false)
  const [notes, setNotes] = useState(false)
  const [snoozing, snooze] = useState(false)
  const open = item.status === 'open'
  const priority = taskPriority(item)
  const overdue = open && item.due !== undefined && item.due < Date.now()
  const completed = item.status === 'done'
  const anchor = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!highlighted) return
    anchor.current?.focus({ preventScroll: true })
    anchor.current?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])
  return (
    <div ref={anchor} tabIndex={-1} className={'dd-task' + (highlighted ? ' dd-highlight' : '')}>
      <div className="dd-task-main">
        {bulk
          ? <input type="checkbox" aria-label={'Select ' + item.title} checked={selected} onChange={toggle} />
          : <button className="ib dd-task-check" aria-label={open ? 'Mark done' : 'Reopen'} title={open ? 'Mark done' : 'Reopen'} onClick={() => change([item], open ? 'done' : 'open')}>
              {open ? <Circle size={19} /> : completed ? <Check size={18} /> : <RotateCcw size={16} />}
            </button>}
        <div className="dd-task-content">
          <div className={'dd-task-title' + (completed ? ' is-done' : '')}>{item.title}</div>
          <div className="dd-meta">
            <small>{sourceName(item.source)}</small>
            {priority !== 'normal' && <span className={'dd-pill ' + (priority === 'urgent' ? 'warning' : '')}>{titleCase(priority)}</span>}
            {item.pinned && <small><Pin size={12} aria-label="Pinned" /></small>}
            {item.due !== undefined && <small className={overdue ? 'dia-hot' : ''}>{overdue ? 'Overdue' : 'Due'} {time(item.due)}</small>}
            {item.until !== undefined && <small>Back {time(item.until)}</small>}
            {item.estimate && <small>{item.estimate} min</small>}
            {item.tags?.map((tag) => <button key={tag} className="dd-pill dd-tag" onClick={() => openFilter(tag)}>{tag}</button>)}
            {item.detail && <button className="dia-link" aria-expanded={notes} onClick={() => setNotes(!notes)}>{notes ? 'Hide notes' : 'Notes'}</button>}
          </div>
          {notes && <p className="dd-note">{item.detail}</p>}
        </div>
        {!bulk && (
          <div className="dd-row-actions">
            <button className="ib" aria-label="Pin task" title={item.pinned ? 'Unpin task' : 'Pin task'} aria-pressed={!!item.pinned} onClick={() => safe(api.call('diaEditTask', item.id, { pinned: !item.pinned }))}><Pin size={15} /></button>
            <button className="ib" aria-label="Edit task" title="Edit task" aria-expanded={editing} onClick={() => edit(!editing)}><Pencil size={15} /></button>
            {open && <button className="ib" aria-label="Snooze task" title="Snooze task" aria-expanded={snoozing} onClick={() => snooze(!snoozing)}><Clock3 size={16} /></button>}
            {item.status !== 'archived' && <button className="ib" aria-label="Archive task" title="Archive task" onClick={() => change([item], 'archived')}><Archive size={15} /></button>}
            {item.url && <button className="ib" aria-label="Open source" title="Open source" onClick={() => openDiaLink(item.url)}><ArrowUpRight size={16} /></button>}
          </div>
        )}
      </div>
      {editing && !bulk && <TaskFields item={item} close={() => edit(false)} submit={(patch) =>
        safe(api.call('diaEditTask', item.id, { ...patch, title: item.source === 'Manual' ? patch.title : undefined }))} />}
      {snoozing && open && !bulk && (
        <form className="dd-actions dd-snooze" onSubmit={(event) => {
          event.preventDefault()
          const value = new FormData(event.currentTarget).get('snooze')
          const until = new Date(String(value)).getTime()
          if (Number.isFinite(until) && until > Date.now() && until < Date.now() + 30 * 86400000) {
            change([item], 'snoozed', until)
            snooze(false)
          } else {
            const input = event.currentTarget.elements.namedItem('snooze') as HTMLInputElement
            input.setCustomValidity('Choose a time within the next 30 days.')
            input.reportValidity()
          }
        }}>
          <button type="button" className="btn" onClick={() => { change([item], 'snoozed', Date.now() + 3600000); snooze(false) }}>In one hour</button>
          <button type="button" className="btn" onClick={() => { change([item], 'snoozed', tomorrowMorning(morning)); snooze(false) }}><Sunrise size={14} /> Tomorrow morning</button>
          <input type="datetime-local" name="snooze" aria-label="Custom snooze time" required onChange={(event) => event.target.setCustomValidity('')} />
          <button className="btn">Set time</button>
        </form>
      )}
    </div>
  )
}

export function Work({ items, morning, refresh, compact, initialFilter, target, openWork }: {
  items: DiaItem[]
  morning: string
  refresh: ReactNode
  compact?: boolean
  initialFilter?: string
  target?: string
  openWork?: (tag?: string) => void
}) {
  const [status, setStatus] = useState<DiaItem['status'] | 'all'>(() => items.find((item) => item.id === target)?.status ?? 'open')
  const [task, edit] = useState('')
  const [adding, setAdding] = useState(false)
  const [createBusy, setCreateBusy] = useState(false)
  const [query, search] = useState('')
  const [source, setSource] = useState('')
  const [tag, setTag] = useState(initialFilter?.startsWith('tag:') ? initialFilter.slice(4) : '')
  const [priority, setPriority] = useState('')
  const [due, setDue] = useState(initialFilter === 'due' ? 'today' : '')
  const [pinned, setPinned] = useState(false)
  const [sort, setSort] = useState('priority')
  const [group, setGroup] = useState('none')
  const [bulk, setBulk] = useState(false)
  const [checked, setChecked] = useState<string[]>([])
  const [undo, setUndo] = useState<TaskStatusChange[]>([])
  const [busy, setBusy] = useState(false)
  const now = Date.now()
  const today = dateKey(new Date(now))
  const sources = [...new Set(items.map((item) => item.source))].sort()
  const tags = [...new Set(items.flatMap((item) => item.tags ?? []))].sort()
  function clearFilters() {
    search(''); setSource(''); setTag(''); setPriority(''); setDue(''); setPinned(false)
  }
  function inDueFilter(item: DiaItem) {
    if (!due) return true
    if (due === 'none') return !item.due
    if (!item.due) return false
    return due === 'overdue' ? item.due < now : dateValue(item.due) <= today
  }
  const visible = items.filter((item) => (status === 'all' || item.status === status) &&
    (!source || item.source === source) && (!tag || item.tags?.includes(tag)) &&
    (!priority || taskPriority(item) === priority) && (!pinned || item.pinned) && inDueFilter(item) &&
    matches(query, item.title, item.detail, sourceName(item.source), item.tags?.join(' '))
  ).sort((a, b) => {
    const pin = Number(!!b.pinned) - Number(!!a.pinned)
    if (pin) return pin
    if (sort === 'new') return b.first - a.first
    if (sort === 'name') return a.title.localeCompare(b.title)
    const deadline = (a.due ?? Infinity) - (b.due ?? Infinity) || 0
    if (sort === 'due') return deadline || b.first - a.first
    return taskPriorities.indexOf(taskPriority(b)) - taskPriorities.indexOf(taskPriority(a)) || deadline || b.first - a.first
  })
  const rows = compact ? visible.slice(0, 5) : visible
  const groups = new Map<string, DiaItem[]>()
  for (const item of rows) {
    const name = group === 'source' ? sourceName(item.source) : group === 'priority' ? titleCase(taskPriority(item)) : ''
    const groupItems = groups.get(name) ?? []
    groupItems.push(item)
    groups.set(name, groupItems)
  }
  const selected = visible.filter((item) => checked.includes(item.id))
  const allSelected = visible.length > 0 && selected.length === visible.length
  async function change(tasks: DiaItem[], status: DiaItem['status'], until?: number) {
    if (busy) return
    const restore = tasks.filter((item) => item.status !== status || status === 'snoozed')
    if (!restore.length) return
    setBusy(true)
    try {
      const count = await safe(api.call('diaTaskStatuses', restore.map((item) => ({ id: item.id, status, until }))))
      if (count) {
        setUndo(restore.map(({ id, status, until, completedAt, at }) => ({
          id, status, until, completedAt: status === 'done' ? completedAt ?? at : undefined
        })))
        setChecked([])
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="dia-tasks dd-work">
      <div className="dia-line"><h3><ListChecks size={17} /> Pending work</h3>{refresh}</div>
      <div className="dd-statuses" role="group" aria-label="Task status">
        {(compact ? statuses.slice(0, 3) : [...statuses, 'all' as const]).map((value) => (
          <button className="btn" aria-pressed={value === status} key={value} onClick={() => { setStatus(value); setChecked([]) }}>
            {titleCase(value)}{!compact && <small>{value === 'all' ? items.length : items.filter((item) => item.status === value).length}</small>}
          </button>
        ))}
      </div>
      <form className="dia-add" onSubmit={async (event) => {
        event.preventDefault()
        if (!task.trim() || createBusy) return
        setCreateBusy(true)
        try {
          if (await safe(api.call('diaAddTask', task.trim()))) {
            edit(''); setStatus('open'); clearFilters()
          }
        } finally {
          setCreateBusy(false)
        }
      }}>
        <Plus size={16} aria-hidden="true" />
        <input placeholder="Add a task" aria-label="Add a task" value={task} maxLength={500} onChange={(event) => edit(event.target.value)} />
        {task.trim() && <button className="btn" disabled={createBusy}>Add</button>}
        <button type="button" className="ib dd-add-details" aria-label="Add task with details" title="Add task with details" aria-expanded={adding} onClick={() => setAdding(!adding)}><Pencil size={16} /></button>
      </form>
      {adding && <TaskFields adding initialTitle={task} close={() => setAdding(false)} submit={async (patch) => {
        const result = await safe(api.call('diaCaptureTask', patch))
        if (result) { edit(''); setStatus('open'); clearFilters() }
        return result
      }} />}
      {!compact && (
        <div className="dd-toolbar">
          <SearchInput label="Search tasks" value={query} change={search} />
          <select aria-label="Task source" value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="">All sources</option>
            {sources.map((value) => <option value={value} key={value}>{sourceName(value)}</option>)}
          </select>
          <select aria-label="Task tag" value={tag} onChange={(event) => setTag(event.target.value)}>
            <option value="">All tags</option>
            {tags.map((value) => <option key={value}>{value}</option>)}
          </select>
          <select aria-label="Filter task priority" value={priority} onChange={(event) => setPriority(event.target.value)}>
            <option value="">Any priority</option>
            {taskPriorities.map((value) => <option value={value} key={value}>{titleCase(value)}</option>)}
          </select>
          <select aria-label="Filter due date" value={due} onChange={(event) => setDue(event.target.value)}>
            <option value="">Any deadline</option><option value="today">Due today or overdue</option>
            <option value="overdue">Overdue</option><option value="none">No due date</option>
          </select>
          <select aria-label="Sort tasks" value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="priority">Priority first</option><option value="due">Due date</option>
            <option value="new">Newest created</option><option value="name">Title</option>
          </select>
          <select aria-label="Group tasks" value={group} onChange={(event) => setGroup(event.target.value)}>
            <option value="none">No grouping</option><option value="source">Group by source</option><option value="priority">Group by priority</option>
          </select>
          <button className="btn" aria-pressed={pinned} onClick={() => setPinned(!pinned)}><Pin size={14} /> Pinned</button>
          <button className="btn" aria-pressed={bulk} onClick={() => { setBulk(!bulk); setChecked([]) }}>Select tasks</button>
          {(query || source || tag || priority || due || pinned) && <button className="btn gh" onClick={clearFilters}><X size={14} /> Clear filters</button>}
        </div>
      )}
      {bulk && <div className="dd-bulk dd-actions">
        <label><input type="checkbox" checked={allSelected} onChange={() => setChecked(allSelected ? [] : visible.map((item) => item.id))} /> Select all visible</label>
        <small>{selected.length} selected</small>
        <button className="btn" disabled={!selected.length || busy} onClick={() => change(selected, 'done')}>Complete selected</button>
        <button className="btn" disabled={!selected.length || busy} onClick={() => change(selected, 'open')}>Reopen selected</button>
        <button className="btn" disabled={!selected.length || busy} onClick={() => change(selected, 'snoozed', tomorrowMorning(morning))}>Snooze selected</button>
        <button className="btn" disabled={!selected.length || busy} onClick={() => change(selected, 'archived')}>Archive selected</button>
      </div>}
      {undo.length > 0 && <div className="dd-feedback dd-actions">
        <span role="status">{undo.length === 1 ? 'Task updated' : undo.length + ' tasks updated'}</span>
        <button className="btn gh" disabled={busy} onClick={async () => {
          setBusy(true)
          try {
            if (await safe(api.call('diaTaskStatuses', undo)) !== null) setUndo([])
          } finally { setBusy(false) }
        }}><RotateCcw size={14} /> Undo</button>
        <button className="ib" aria-label="Dismiss task update" onClick={() => setUndo([])}><X size={14} /></button>
      </div>}
      {!rows.length && <Empty title={items.length ? 'No matching tasks' : 'No tasks yet'} />}
      {!compact && !!rows.length && <p className="dd-count" role="status">{rows.length} {rows.length === 1 ? 'task' : 'tasks'}</p>}
      {[...groups].map(([name, tasks]) => (
        <div key={name} className="dd-task-group">
          {name && <h4>{name} <small>{tasks.length}</small></h4>}
          {tasks.map((item) => <TaskRow key={item.id} item={item} change={change} morning={morning} bulk={bulk}
            selected={checked.includes(item.id)} highlighted={target === item.id}
            openFilter={(tag) => compact ? openWork?.(tag) : setTag(tag)}
            toggle={() => setChecked(checked.includes(item.id) ? checked.filter((id) => id !== item.id) : [...checked, item.id])} />)}
        </div>
      ))}
      {compact && visible.length > rows.length && <button className="dia-link" onClick={() => openWork?.()}>View all {visible.length} tasks <ArrowUpRight size={14} /></button>}
    </section>
  )
}
