// Runs inside web pages, in a world the page itself cannot reach.
(() => {
  if (globalThis.__thunder) return
  const items = new Map()
  let next = 1
  let host, light, ring, picking, taught
  const known = new WeakMap()
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'HEAD'])
  const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TR|UL|BR)$/
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const press = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[contenteditable=""],[contenteditable=true],[onclick]'
  const secret = (el) => el.tagName === 'INPUT' && (el.type === 'password' || /^(cc-|one-time-code|current-password|new-password)/.test(el.autocomplete || '') || /card.?(number|no)|cvv|cvc|security.?code|otp|passcode/i.test(`${el.name} ${el.id}`))
  const hidden = (el) => {
    const s = getComputedStyle(el)
    return s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05 || parseFloat(s.fontSize) < 2
  }
  function label(el) {
    const by = el.getAttribute('aria-labelledby')
    const named = clean(el.getAttribute('aria-label')) || (by && clean(by.split(/\s+/).map((id) => el.getRootNode().getElementById?.(id)?.textContent).join(' ')))
    if (named) return named.slice(0, 120)
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      if (/^(submit|button|reset)$/.test(el.type)) return clean(el.value || el.type)
      const tag = el.labels?.[0]?.cloneNode(true)
      for (const c of tag?.querySelectorAll('input,select,textarea,button') ?? []) c.remove()
      return clean(clean(tag?.textContent) || el.placeholder || el.title || el.name).slice(0, 120)
    }
    return clean(el.innerText || el.textContent || el.title || el.querySelector('img[alt]')?.alt).slice(0, 120)
  }
  function kind(el) {
    const role = el.getAttribute('role')
    if (el.tagName === 'A') return 'link'
    if (el.tagName === 'SELECT') return 'list'
    if (el.tagName === 'TEXTAREA' || el.isContentEditable) return 'text'
    if (el.tagName === 'INPUT') return /^(submit|button|reset|image)$/.test(el.type) ? 'button' : /^(checkbox|radio|file)$/.test(el.type) ? el.type : 'text'
    return role || 'button'
  }
  const ref = (el) => {
    let n = known.get(el)
    if (!n) known.set(el, (n = next++))
    items.set(n, new WeakRef(el))
    return n
  }
  function mark(el) {
    const k = kind(el)
    const name = JSON.stringify(label(el))
    if (secret(el)) return `[${ref(el)} private ${name}]`
    let more = ''
    if (k === 'link') { try { const u = new URL(el.href); more = ' ' + (u.origin === location.origin ? u.pathname + u.search : u.host + u.pathname).slice(0, 80) } catch {} }
    if (k === 'text') { const v = clean(el.isContentEditable ? el.innerText : el.value).slice(0, 200); if (v) more = ` =${JSON.stringify(v)}` }
    if (k === 'list') more = ` =${JSON.stringify(clean(el.selectedOptions[0]?.text))} of ${[...el.options].slice(0, 30).map((o) => clean(o.text)).join(' / ')}`
    if (el.checked || el.getAttribute('aria-checked') === 'true') more += ' on'
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') more += ' off'
    return `[${ref(el)} ${k} ${name}${more}]`
  }
  function read() {
    let out = ''
    let count = 0
    const walk = (node) => {
      if (count++ > 40000 || out.length > 400000) return
      if (node.nodeType === 3) { const t = node.data.replace(/\s+/g, ' '); if (t !== ' ' || /\S$/.test(out)) out += t; return }
      if (node.nodeType !== 1 || node === host || SKIP.has(node.tagName.toUpperCase()) || hidden(node)) return
      if (node.tagName === 'IFRAME') { out += `\n[embedded page ${node.src.slice(0, 80)}]\n`; return }
      if (node.matches(press)) { out += ` ${mark(node)} `; return }
      if (node.tagName === 'IMG') { if (clean(node.alt)) out += ` (picture: ${clean(node.alt).slice(0, 100)}) `; return }
      const block = BLOCK.test(node.tagName)
      if (block) out += '\n'
      if (/^H[1-6]$/.test(node.tagName)) out += '#'.repeat(+node.tagName[1]) + ' '
      for (const c of (node.shadowRoot ?? node).childNodes) walk(c)
      if (/^T[DH]$/.test(node.tagName)) out += ' | '
      if (block) out += '\n'
    }
    if (document.body) walk(document.body)
    return {
      url: location.href, title: clean(document.title).slice(0, 200),
      text: out.split('\n').map((l) => l.replace(/ +/g, ' ').trim()).filter(Boolean).join('\n'),
      signIn: [...document.querySelectorAll('input[type=password]')].some((e) => !hidden(e) && e.getClientRects().length > 0)
    }
  }
  const get = (n) => { const el = items.get(n)?.deref(); return el?.isConnected ? el : null }
  function about(n) {
    const el = get(n)
    if (!el) return null
    const form = el.form ?? el.closest('form')
    const fields = form ? [...form.elements].filter((e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/^(hidden|submit|button|reset|image)$/.test(e.type)) : []
    const submits = !!form && (/^(submit|image)$/.test(el.type ?? '') || el.tagName === 'BUTTON' && el.type === 'submit')
    return {
      label: label(el), kind: kind(el), url: location.href, secret: secret(el), submits,
      href: el.tagName === 'A' && /^https?:/.test(el.href) ? el.href : '',
      method: form ? (form.getAttribute('method') || 'get').toLowerCase() : '', fields: fields.length,
      search: el.type === 'search' || !!el.closest('[role=search],search') || !!form && fields.length === 1 && (fields[0].type === 'search' || /^(q|query|search|s|keyword)$/i.test(fields[0].name)),
      filled: fields.filter((e) => !secret(e) && !/^(checkbox|radio|file)$/.test(e.type) && e.value).slice(0, 6).map((e) => `${label(e)}: ${clean(e.value).slice(0, 80)}`)
    }
  }
  function lamp() {
    if (host?.isConnected) return
    host = document.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647'
    const root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = '<style>i{position:fixed;left:0;top:0;width:16px;height:16px;margin:-8px;border-radius:50%;background:#A3AEF7;box-shadow:0 0 18px 7px #8794F5aa;opacity:0;transition:transform .38s cubic-bezier(.3,.8,.25,1),opacity .3s}b{position:fixed;border:2px solid #8794F5;border-radius:8px;opacity:0;transition:opacity .3s}@media(prefers-reduced-motion:reduce){i,b{transition:none}}</style><i></i><b></b>'
    light = root.querySelector('i')
    ring = root.querySelector('b')
    document.documentElement.append(host)
  }
  function shine(rect, dot = true, warm = false) {
    lamp()
    light.style.opacity = dot ? '1' : '0'
    light.style.background = warm ? '#E9BE84' : '#A3AEF7'
    light.style.transform = `translate(${Math.max(12, rect.right - 14)}px,${rect.top + rect.height / 2}px)`
    Object.assign(ring.style, { opacity: '1', borderColor: warm ? '#E9BE84' : '#8794F5', left: `${rect.left - 4}px`, top: `${rect.top - 4}px`, width: `${rect.width + 4}px`, height: `${rect.height + 4}px` })
  }
  const off = () => { if (host) { host.remove(); host = null } }
  function glow(n, warm) {
    const el = get(n)
    if (!el) return false
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    shine(el.getBoundingClientRect(), true, warm)
    return true
  }
  // Puts a ring around the first place on the page that has these words.
  function glowText(words) {
    const want = clean(words).toLowerCase()
    if (!want || !document.body) return false
    const nodes = []
    let all = ''
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode());) {
      if (SKIP.has(n.parentElement?.tagName) || !n.data.trim()) continue
      const t = n.data.toLowerCase().replace(/\s/g, ' ')
      nodes.push({ n, at: all.length })
      all += t + ' '
    }
    const re = new RegExp(want.split(' ').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'))
    const m = re.exec(all)
    if (!m) return false
    const spot = (i) => { const q = nodes.findLast((x) => x.at <= i); return [q.n, Math.min(q.n.length, i - q.at)] }
    const r = document.createRange()
    r.setStart(...spot(m.index))
    r.setEnd(...spot(m.index + m[0].length))
    r.startContainer.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' })
    shine(r.getBoundingClientRect(), false)
    addEventListener('scroll', off, { once: true, capture: true, passive: true })
    return true
  }
  function click(n, was) {
    const el = get(n)
    if (!el || label(el) !== was) return 'The page changed. Read it again.'
    if (el.disabled) return 'That is switched off on the page.'
    el.focus?.({ preventScroll: true })
    el.click()
    return ''
  }
  function fill(n, text, enter) {
    const el = get(n)
    if (!el) return 'The page changed. Read it again.'
    if (secret(el)) return 'That field is private.'
    el.focus({ preventScroll: true })
    if (el.tagName === 'SELECT') {
      const want = clean(text).toLowerCase()
      const o = [...el.options].find((x) => clean(x.text).toLowerCase() === want || x.value === text) ?? [...el.options].find((x) => clean(x.text).toLowerCase().includes(want))
      if (!o) return 'The list has no such choice.'
      el.value = o.value
    } else if (el.isContentEditable) {
      getSelection().selectAllChildren(el)
      document.execCommand('insertText', false, text)
    } else if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|file|submit|button)$/.test(el.type)) {
      Object.getOwnPropertyDescriptor(el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set.call(el, text)
    } else return 'That is not something to type in.'
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    if (enter) {
      const go = el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
      if (go && el.form) el.form.requestSubmit()
    }
    return ''
  }
  // The person points at something, to talk about it.
  function pick() {
    picking?.(null)
    return new Promise((resolve) => {
      const over = (e) => shine(e.target.getBoundingClientRect(), false)
      const stop = (v) => {
        removeEventListener('pointermove', over, true)
        for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click']) removeEventListener(t, take, true)
        removeEventListener('keydown', key, true)
        picking = null
        off()
        resolve(v)
      }
      const take = (e) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (e.type !== 'click') return
        const el = e.target
        stop({ url: location.href, text: clean(el.innerText || label(el)).slice(0, 600), element: el.cloneNode(false).outerHTML.replace(/\svalue="[^"]*"/, '').slice(0, 200) })
      }
      const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); stop(null) } }
      addEventListener('pointermove', over, true)
      for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click']) addEventListener(t, take, true)
      addEventListener('keydown', key, true)
      picking = stop
    })
  }
  const unpick = () => picking?.(null)
  // What the person did, in words that still find the thing next time.
  function teach(on) {
    if (taught) { removeEventListener('click', taught, true); removeEventListener('change', taught, true); taught = null }
    if (!on) return
    taught = (e) => {
      if (!e.isTrusted) return
      const el = e.composedPath()[0]?.closest?.(press)
      if (!el) return
      const k = kind(el)
      if (e.type === 'click' && k !== 'text' && k !== 'list') console.debug('thunder-taught:' + JSON.stringify({ do: 'press', kind: k, label: label(el), url: location.href }))
      if (e.type === 'change' && (k === 'text' || k === 'list')) console.debug('thunder-taught:' + JSON.stringify({ do: 'fill', kind: k, label: label(el), url: location.href, secret: secret(el), text: secret(el) ? '' : k === 'list' ? clean(el.selectedOptions[0]?.text) : el.value }))
    }
    addEventListener('click', taught, true)
    addEventListener('change', taught, true)
  }
  const pageOf = (el) => { try { return el.contentDocument } catch { return null } }
  function active() {
    let el = document.activeElement
    for (;;) {
      if (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
      else if (el?.tagName === 'IFRAME' && pageOf(el)?.activeElement) el = pageOf(el).activeElement
      else break
    }
    if (!el || el === document.body || el.tagName === 'BODY' && !el.isContentEditable) return null
    if (el.tagName === 'IFRAME') return { frame: true, ref: 0 }
    return { frame: false, ref: ref(el), text: kind(el) === 'text' }
  }
  // What is under a point. Drawings and embedded pages cannot be read, so they come back without a name.
  function at(x, y) {
    let el = document.elementFromPoint(x, y)
    while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el) el = el.shadowRoot.elementFromPoint(x, y)
    if (!el) return null
    if (/^(IFRAME|CANVAS|EMBED|OBJECT|VIDEO)$/i.test(el.tagName)) return { ref: 0, unseen: el.tagName === 'CANVAS' ? 'a drawing' : 'an embedded page', blank: false }
    const hit = el.closest(press)
    return { ref: ref(hit ?? el), unseen: '', blank: !hit && getComputedStyle(el).cursor !== 'pointer' }
  }
  function middle(n) {
    const el = get(n)
    if (!el) return null
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  const spot = (x, y, warm) => shine({ left: x - 8, right: x + 14, top: y - 8, width: 16, height: 16 }, true, warm)
  function scroll(n, way, pages) {
    let el = n ? get(n) : null
    const side = way === 'left' || way === 'right'
    while (el && !(side ? el.scrollWidth > el.clientWidth + 4 : el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement
    el ??= document.scrollingElement
    if (way === 'top' || way === 'bottom') el.scrollTo({ top: way === 'top' ? 0 : el.scrollHeight, behavior: 'instant' })
    else { const by = (side ? el.clientWidth : el.clientHeight) * 0.85 * pages * (way === 'up' || way === 'left' ? -1 : 1); el.scrollBy({ [side ? 'left' : 'top']: by, behavior: 'instant' }) }
    return Math.round(100 * (el.scrollTop + el.clientHeight) / Math.max(1, el.scrollHeight))
  }
  const tag = (n, on) => { const el = get(n); if (!el || el.tagName !== 'INPUT' || el.type !== 'file') return false; if (on) el.setAttribute('data-thunder-file', ''); else el.removeAttribute('data-thunder-file'); return true }
  const has = (words) => clean(document.body?.innerText).toLowerCase().includes(clean(words).toLowerCase())
  function named(k, name) {
    const hits = [...document.querySelectorAll(press)].filter((e) => !hidden(e) && e.getClientRects().length && kind(e) === k && label(e) === name)
    return hits.length ? ref(hits[0]) : 0
  }
  Object.defineProperty(globalThis, '__thunder', { value: { read, about, glow, glowText, off, click, fill, pick, unpick, teach, named, active, at, middle, spot, scroll, tag, has } })
})()
