// Dia is she. A woman's voice first, then the best quality of those.
const HER = /samantha|ava|zoe|allison|susan|nicky|joelle|serena|kate|stephanie|martha|karen|matilda|catherine|moira|tessa|fiona|veena|isha|sangeeta|victoria|\bfemale/i
const HIM = /\bmale|daniel|rishi|alex|fred|tom|evan|nathan|aaron|arthur|oliver|lee|gordon|ralph|albert|junior|eddy|reed|rocko|grandpa/i
export function herVoice(voices = speechSynthesis.getVoices()) {
  const rank = (v: SpeechSynthesisVoice) => (HER.test(v.name) ? 50 : HIM.test(v.name) ? -50 : 0) + (/premium/i.test(v.name) ? 8 : 0) + (/enhanced/i.test(v.name) ? 6 : 0) + (/samantha/i.test(v.name) ? 2 : 0)
  return voices.filter((v) => /^en/i.test(v.lang)).sort((a, b) => rank(b) - rank(a))[0]
}

export interface Reading { stop: () => void }
export interface ReadEvents {
  line: (index: number) => void
  // Characters of this line said so far.
  word: (index: number, char: number) => void
  silent: () => void
  done: () => void
}
// Reads the lines one after another. The words keep moving when there is no sound, and in a meeting she stays silent.
export function read(lines: string[], quiet: boolean, on: ReadEvents): Reading {
  let live = true
  const timers = new Set<number>()
  const wait = (ms: number) => new Promise<void>((r) => { const id = window.setTimeout(() => { timers.delete(id); r() }, ms); timers.add(id) })
  const say = (index: number) => new Promise<void>((resolve) => {
    const text = lines[index], began = performance.now(), need = text.length * 62 + 350
    let heard = false, exact = false, over = false
    const end = () => { if (over) return; over = true; clearInterval(tick); if (live) on.word(index, Infinity); resolve() }
    const tick = window.setInterval(() => {
      if (!live) return end()
      const ms = performance.now() - began
      if (!exact) on.word(index, ms / 62)
      if (!heard && index === 0 && ms > 1500 && ms < 1570 && !quiet) on.silent()
      if ((!heard && ms > need) || ms > need * 3) end()
    }, 60)
    if (quiet) return
    const words = new SpeechSynthesisUtterance(text), voice = herVoice()
    if (voice) { words.voice = voice; words.lang = voice.lang }
    words.rate = 1.02
    words.onstart = () => { heard = true }
    words.onboundary = (e) => { exact = true; if (live) on.word(index, e.charIndex) }
    words.onend = () => { if (heard) end() }
    speechSynthesis.speak(words)
  })
  void (async () => {
    speechSynthesis.cancel()
    for (let i = 0; i < lines.length && live; i++) { on.line(i); await say(i); if (live) await wait(260) }
    if (live) await wait(600)
    if (live) { live = false; on.done() }
  })()
  return { stop: () => { live = false; for (const id of timers) clearTimeout(id); speechSynthesis.cancel() } }
}
