// SpeechAnalyzer may spell Dia phonetically, or split the greeting at a pause.
export function wakeCommand(line: string, prefix = '') {
  const phrase = (prefix + ' ' + line).trim()
  const match = phrase.match(/^(?:hey|hi|hay|okay|ok)[\s,.!–—-]+(?:dia|diya|daya|dea|dya|dee[ -]?ah)\b[\s,.!?:–—-]*/i)
  return match ? phrase.slice(match[0].length).trim() : undefined
}
