import { useEffect, useState } from 'react'

// One thing the page asks for. A new key asks again and forgets the last answer, a new turn asks again and keeps it.
export function useAsked<T>(key: string | null, ask: () => Promise<T>, turn?: unknown) {
  const [got, setGot] = useState<{ key: string; value?: T; why?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [n, bump] = useState(0)
  useEffect(() => {
    if (key === null) return
    let live = true
    setBusy(true)
    ask().then(
      (value) => { if (live) { setGot({ key, value }); setBusy(false) } },
      (e: Error) => { if (live) { setGot((was) => ({ key, value: was?.key === key ? was.value : undefined, why: e.message })); setBusy(false) } }
    )
    return () => { live = false }
  }, [key, turn, n])
  const mine = got && got.key === key ? got : null
  return { value: mine?.value, why: mine?.why, busy, again: () => bump((x) => x + 1), put: (value: T) => { if (key !== null) setGot({ key, value }) } }
}

export interface LostPart { what: string; why?: string; busy: boolean; again: () => void }
export const Lost = ({ what, why, busy, again }: LostPart) => why === undefined ? null
  : <div className="isle-new" role="alert"><span>{what} {why}</span><button type="button" className="btn sm" disabled={busy} onClick={again}>{busy ? 'Trying' : 'Try again'}</button></div>
