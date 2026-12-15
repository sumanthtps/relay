import type { ChatMessage } from './types'

// Also recognize startup errors saved by earlier Relay builds.
export function isFolderError(error: unknown): boolean {
  return typeof error === 'string' && /^(?:Planning stopped\. )?(?:Cannot open the working folder |claude exited \([^)]+\) before a result:[\s\S]*?can['’]t read the current directory \((?:EPERM|EACCES|ENOENT)\))/i.test(error)
}

export function folderFailure(message?: ChatMessage): boolean {
  return !!message && (message.role === 'assistant' && isFolderError(message.meta?.error) && message.content === message.meta?.error ||
    message.role === 'system' && message.meta?.kind === 'error' && isFolderError(message.content))
}
