import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'
import { I } from './icons'
import { api, safe, toast, useStore } from './store'

let count = 0
let line: Promise<unknown> = Promise.resolve()
// The library is large, so it loads with the first drawing. It draws one at a time.
function draw(code: string, host: HTMLElement): Promise<string | null> {
  const css = getComputedStyle(host), v = (name: string) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${name})`
    host.append(probe)
    const [r, g, b, a = 1] = (getComputedStyle(probe).color.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number)
    probe.remove()
    return a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`
  }
  const dark = !!host.closest('.dk')
  const next = line.then(async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base', fontFamily: css.fontFamily,
      themeVariables: { darkMode: dark, background: v('--bg'), primaryColor: v('--rs'), primaryTextColor: v('--tx'), primaryBorderColor: v('--ac'), secondaryColor: v('--pn'), tertiaryColor: v('--pn'), lineColor: v('--tx3'), textColor: v('--tx'), clusterBkg: v('--pn'), clusterBorder: v('--tx3'), edgeLabelBackground: v('--bg'), noteBkgColor: v('--pn'), noteTextColor: v('--tx'), fontSize: '14px' }
    })
    if (!await mermaid.parse(code, { suppressErrors: true })) return null
    return (await mermaid.render(`drawing-${++count}`, code)).svg
  }).catch(() => null)
  line = next
  return next
}

const kinds: [RegExp, string][] = [[/^(?:graph|flowchart)/, 'Flowchart'], [/^sequenceDiagram/, 'Sequence diagram'], [/^gantt/, 'Timeline'], [/^pie/, 'Pie chart'], [/^mindmap/, 'Mind map'], [/^erDiagram/, 'Data diagram'], [/^stateDiagram/, 'State diagram'], [/^classDiagram/, 'Class diagram']]

export function Diagram({ code, children }: { code: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const look = useStore((s) => `${s.settings?.theme} ${s.settings?.accentColor}`)
  const [mac, setMac] = useState(0), [svg, setSvg] = useState<string | null>(null), [asCode, setAsCode] = useState(false), [large, setLarge] = useState(false)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)'), fn = () => setMac((n) => n + 1)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [])
  useEffect(() => {
    let live = true
    // While a reply is being written the drawing grows; half a line keeps the last good one.
    const timer = setTimeout(() => void draw(code, box.current!).then((next) => { if (live && next) setSvg(next) }), 200)
    return () => { live = false; clearTimeout(timer) }
  }, [code, look, mac])
  const start = code.replace(/^\s*(?:---[^]*?---\s*|%%.*\n\s*)*/, ''), name = kinds.find(([re]) => re.test(start))?.[1] ?? 'Diagram'
  const drawing = svg && !asCode
  return (
    <div ref={box} className={drawing ? 'drawing' : undefined}>
      {svg && <div className="drawing-bar">
        <span>{name}</span>
        <button type="button" onClick={() => setAsCode(!asCode)}>{asCode ? 'Show drawing' : 'Show code'}</button>
        {drawing && <button type="button" onClick={() => setLarge(true)}>Larger</button>}
        <button type="button" onClick={() => void safe(api.call('copyText', code)).then((r) => { if (r !== null) toast('Copied the code') })}>Copy code</button>
      </div>}
      {drawing ? <div className="drawing-in" role="img" aria-label={`${name}. The code has the same content.`} dangerouslySetInnerHTML={{ __html: svg }} /> : children}
      {large && svg && <Modal label={name} close={() => setLarge(false)}><div className="drawing-large">
        <button type="button" className="ib" aria-label="Close" onClick={() => setLarge(false)}><I n="x" /></button>
        <div className="drawing-in" tabIndex={0} role="img" aria-label={name} dangerouslySetInnerHTML={{ __html: svg.replaceAll(/\bdrawing-(\d+)\b/g, 'drawing-large-$1') }} />
      </div></Modal>}
    </div>
  )
}
