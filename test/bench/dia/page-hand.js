// Runs inside a hidden test page and answers like the Mac helper does: a list of controls, and clicks and typing on them.
(() => {
  const roles = { BUTTON: 'button', A: 'link', SELECT: 'menu button', TEXTAREA: 'text area', LI: '', OPTION: 'menu item' }
  let ids = []
  const role = (e) => (e.tagName === 'INPUT' ? { checkbox: 'checkbox', radio: 'radio', password: 'password field', search: 'search field' }[e.type] ?? 'text field' : roles[e.tagName])
  const clean = (s, n) => { s = (s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s }
  const name = (e) => clean(e.getAttribute('aria-label') || (e.labels?.[0] ? [...e.labels[0].childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ') : '') || (role(e) === 'button' || role(e) === 'link' ? e.innerText : '') || e.placeholder, 90)
  const blocked = (e) => { const d = document.querySelector('dialog[open]'); return d && !d.contains(e) }
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0 ? r : null }
  const describe = (e) => (e ? { role: role(e) ?? 'group', name: name(e) } : {})
  window.DIA = {
    look() {
      ids = []
      const controls = [], text = []
      let near = [], fresh = false, chars = 0
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.nodeType === 3) {
          const p = n.parentElement, t = clean(n.data, 500)
          if (!t || ['SCRIPT', 'STYLE', 'OPTION', 'TEXTAREA'].includes(p.tagName) || blocked(p) || !p.offsetParent && !p.closest('dialog[open]')) continue
          if (p.closest('button,a')) continue
          const box = document.createRange(); box.selectNode(n)
          const r = box.getBoundingClientRect()
          if (r.bottom <= 0 || r.top >= innerHeight) continue
          if (chars < 5000) { text.push(t); chars += t.length }
          if (fresh) { near = []; fresh = false }
          near.push(clean(t, 50))
          continue
        }
        const kind = role(n)
        if (!kind || kind === 'menu item' || blocked(n) || !n.getBoundingClientRect().width) continue
        const r = n.getBoundingClientRect(), on = shown(n)
        if (!on && controls.filter((c) => c.off).length >= 60 || controls.length >= 260) continue
        const c = { id: ids.push(n), role: kind, name: name(n), x: r.x, y: r.y, w: r.width, h: r.height }
        const value = kind === 'checkbox' ? (n.checked ? '1' : '0') : kind === 'menu button' ? n.selectedOptions[0]?.text : n.value
        if (value && n.tagName !== 'BUTTON') c.value = kind === 'text area' ? value.slice(0, 16000) : clean(value, 160)
        if (n.disabled) c.disabled = true
        if (!on) c.off = true
        if (document.activeElement === n) c.focused = true
        if (near.length) c.near = clean(near.slice(-2).join(' '), 80)
        fresh = true
        controls.push(c)
      }
      const count = {}
      for (const c of controls) count[c.role + c.name] = (count[c.role + c.name] ?? 0) + 1
      for (const c of controls) if (count[c.role + c.name] < 2) delete c.near
      return { controls, text, frame: { x: 0, y: 0, w: innerWidth, h: innerHeight } }
    },
    find(id) {
      const e = ids[id - 1]
      if (!e) return { code: 'target', error: 'That control is not on the list.' }
      if (!e.isConnected) return { code: 'moved', error: 'That control has gone.' }
      const r = e.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, on: !!shown(e), target: describe(e), role: role(e), focus: describe(document.activeElement === document.body ? null : document.activeElement) }
    },
    at(x, y) { return { x, y, at: describe(document.elementFromPoint(x, y)?.closest('button,a,input,select,textarea')), focus: describe(document.activeElement === document.body ? null : document.activeElement) } },
    press(id) { const e = ids[id - 1]; if (e.disabled) return { code: 'disabled', error: name(e) + ' is greyed out.' }; if (role(e) === 'menu button') return { code: 'menu', error: 'Use pick for that menu. There is: ' + [...e.options].map((o) => o.text).join(', ') }; e.click(); return { how: 'press' } },
    pick(id, text) {
      const e = ids[id - 1], o = [...(e.options ?? [])].find((o) => o.text.toLowerCase() === text.trim().toLowerCase())
      if (!o) return { code: 'menu', error: 'No item called ' + text + '. There is: ' + [...(e.options ?? [])].map((x) => x.text).join(', ') }
      e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return { how: 'pick' }
    },
    focus(id) { if (id) { const e = ids[id - 1]; if (e.type === 'password') return { code: 'password', error: 'That is a password field.' }; e.focus() } return {} },
    all() { const e = document.activeElement; e?.select?.(); return {} },
    typed() { const e = document.activeElement; return e && 'value' in e && role(e) !== 'button' ? { value: e.value } : {} }
  }
})()
