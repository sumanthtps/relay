import { describe, expect, it } from 'vitest'
import { addDays, addMonths, monthDays, parseTime } from '../src/shared/when'

describe('days and times', () => {
  it('reads times the way people type them', () => {
    const said = { '16:00': '16:00', '4pm': '16:00', '4:30 PM': '16:30', '4.30 p.m.': '16:30', '930': '09:30', '1630': '16:30', '9': '09:00', '12 am': '00:00', '12pm': '12:00', '4:00\u202fPM': '16:00' }
    for (const [text, time] of Object.entries(said)) expect(parseTime(text), text).toBe(time)
    for (const text of ['', 'soon', '25:00', '9:75', '13pm', '0am', '123456']) expect(parseTime(text), text).toBeNull()
  })
  it('lays a month out in whole weeks from Monday', () => {
    const dec = monthDays('2026-12-24')
    expect([dec.length, dec[0], dec.at(-1)]).toEqual([35, '2026-11-30', '2027-01-03'])
    expect(monthDays('2027-02-10')).toHaveLength(28)
    expect(monthDays('2026-08-01')).toHaveLength(42)
  })
  it('moves by days and months without skipping one', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
  })
})
