// Only match a standalone request. Multi-step instructions need a screen and a follow-up.
export function requestedApp(text: string) {
  const match = text.trim().match(/^(?:please\s+)?(?:open|launch|start)\s+(?:the\s+)?(.+?)(?:\s+app)?(?:\s+please)?[.!?]*$/i)
  if (!match || /\b(?:and|then|with|in|on)\b|[,:/\\]/i.test(match[1])) return
  return match[1].trim()
}

// SpeechAnalyzer may spell Dia phonetically, or split the greeting at a pause.
export function wakeCommand(line: string, prefix = '') {
  const phrase = (prefix + ' ' + line).trim()
  const match = phrase.match(/^(?:hey|hi|hay|okay|ok)[\s,.!–—-]+(?:dia|diya|daya|dea|dya|dee[ -]?ah)\b[\s,.!?:–—-]*/i)
  return match ? phrase.slice(match[0].length).trim() : undefined
}
