import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { matchesDiaReview, parseDiaPoint, parseDiaReviewAction } from '../src/shared/dia-review'

describe('Dia action review', () => {
  it('rejects missing, clipped and invalid target coordinates instead of picking the center', () => {
    for (const fields of [{}, { x:0.5 }, { x:1,y:0.5 }, { x:NaN,y:0.8 }, {x:0.3,y:-0.4}]) {
      expect(() => parseDiaReviewAction({kind:'click',explanation:'Click',...fields})).toThrow('locate')
    }
    expect(parseDiaReviewAction({kind:'click',x:0.25,y:0.75,explanation:'Click'})).toMatchObject({x:0.25,y:0.75})
  })
  it('requires drag end and actionable text; accepted native point may be on a negative-origin monitor', () => {
    expect(() => parseDiaReviewAction({kind:'drag',x:0.2,y:0.2,x2:0.7,explanation:'Drag'})).toThrow('both ends')
    expect(() => parseDiaReviewAction({kind:'type',explanation:'Enter text'})).toThrow('specify')
    expect(parseDiaPoint([-180,264])).toEqual({x:-180,y:264})
    expect(() => parseDiaPoint([0,null])).toThrow('verify')
  })
  it('rejects an expired, cross-window, canceled or replaced proposal', () => {
    const share = new AbortController()
    const p = {id:'review-test',sender:7,expires:120,share}
    expect(matchesDiaReview(p,'review-test',7,share,120)).toBe(true)
    expect(matchesDiaReview(p,'review-test',7,share,121)).toBe(false)
    expect(matchesDiaReview(p,'review-test',8,share,119)).toBe(false)
    expect(matchesDiaReview(p,'review-test',7,new AbortController(),119)).toBe(false)
    expect(matchesDiaReview(p,'different',7,share,119)).toBe(false)
    share.abort()
    expect(matchesDiaReview(p,'review-test',7,share,119)).toBe(false)
  })
  it('keeps approval and picker motion behind the reduced-motion preference', () => {
    const css = readFileSync(new URL('../src/renderer/src/dia-motion.css', import.meta.url),'utf8')
    const motion = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'), css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(motion).toMatch(/\.dl-review-actions\s*\{\s*animation:/)
    expect(motion).toMatch(/\.dl-picker\s*\{\s*animation:/)
  })
})
