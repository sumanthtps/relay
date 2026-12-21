import { statfs } from 'node:fs/promises'
import { dialog } from 'electron'
import { arch, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { chatLocal, installedModels, pullModel } from '../core/localModels'
import { localWorkspace, type WorkspaceEdit } from '../core/localWorkspace'
import { repositoryContext } from '../core/repositoryContext'
import type { LocalMessage } from '../shared/localModels'

const sourceTypes = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'kt', 'go', 'rs', 'swift', 'rb', 'c', 'cpp', 'h', 'cs', 'css', 'html', 'sql', 'md']

export function localModelsApi(emit: (sender: number, type: string, data: unknown) => void) {
  const workspace = localWorkspace()
  let active: { id: string; sender: number; controller: AbortController } | null = null
  async function job<T>(id: string, sender: number, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid local model job.')
    if (active) throw new Error('A local model job is already running.')
    const controller = new AbortController()
    active = { id, sender, controller }
    try {
      return await work(AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]))
    } finally {
      active = null
    }
  }
  const owners = new Map<string, number>()
  const contexts = new Map<number, Awaited<ReturnType<typeof repositoryContext>>>()
  function assertOwner(id: string, sender: number) {
    if (owners.get(id) !== sender) throw new Error('Choose the source file again in this window.')
  }
  return {
    localModelsStatus: async () => {
      const modelsDir = process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models')
      const fs = await statfs(modelsDir).catch(() => process.env.OLLAMA_MODELS ? null : statfs(homedir()).catch(() => null))
      let models: Awaited<ReturnType<typeof installedModels>> = []
      let error: string | null = null
      try { models = await installedModels() } catch (e) { error = e instanceof Error ? e.message : String(e) }
      return { models, error, ram: totalmem(), disk: fs ? fs.bsize * fs.bavail : null, arch: arch() }
    },
    localModelPickContext: async (sender?: number) => {
      if (typeof sender !== 'number' || sender < 0) throw new Error('Unknown local model window.')
      const choice = await dialog.showOpenDialog({ title: 'Choose a read-only project context folder', properties: ['openDirectory'] })
      if (choice.canceled || !choice.filePaths[0]) return null
      const selected = await repositoryContext(choice.filePaths[0])
      if (!contexts.has(sender) && contexts.size >= 16) contexts.delete(contexts.keys().next().value!)
      contexts.set(sender, selected)
      return { name: selected.name, files: selected.files, limited: selected.limited }
    },
    localModelPreviewContext: (selection: string[], sender = -1) => {
      const selected = contexts.get(sender)
      if (!selected) throw new Error('Choose the context folder again in this window.')
      return selected.preview(selection)
    },
    localModelPickSource: async (sender?: number) => {
      const choice = await dialog.showOpenDialog({ title: 'Attach one source file to local chat', properties: ['openFile'], filters: [{ name: 'Source code and Markdown', extensions: sourceTypes }] })
      const path = choice.filePaths[0]
      if (choice.canceled || !path) return null
      const source = await workspace.add(path)
      if (typeof sender !== 'number') throw new Error('Unknown local model window.')
      if (owners.size >= 20) owners.delete(owners.keys().next().value!)
      owners.set(source.id, sender)
      return source
    },
    localModelApply: (id: string, expected: string, replacement: string, sender = -1) => {
      assertOwner(id, sender)
      return workspace.apply(id, expected, replacement)
    },
    localModelApplyBatch: (edits: WorkspaceEdit[], sender = -1) => {
      if (!Array.isArray(edits) || edits.length < 2 || edits.length > 4) throw new Error('Choose two to four approved edits.')
      for (const edit of edits) {
        if (!edit || typeof edit.id !== 'string') throw new Error('Invalid batch entry.')
        assertOwner(edit.id, sender)
      }
      const context = contexts.get(sender)
      if (!context) throw new Error('Choose a project context folder before applying a batch.')
      return workspace.applyBatch(context.root, edits)
    },
    localModelUndo: (id: string, expected: string, sender = -1) => {
      assertOwner(id, sender)
      return workspace.undo(id, expected)
    },
    localModelCheckFile: (id: string, replacement: string, sender = -1) => {
      assertOwner(id, sender)
      return workspace.check(id, replacement)
    },
    localModelPull: (id: string, model: string, sender = -1) => job(id, sender, 2 * 60 * 60 * 1000, (signal) =>
      pullModel(model, signal, (status) => emit(sender, 'local-model-progress', { id, status }))),
    localModelChat: (id: string, model: string, messages: LocalMessage[], sender = -1) => job(id, sender, 5 * 60 * 1000, (signal) =>
      chatLocal(model, messages, signal, (text) => emit(sender, 'local-model-progress', { id, text }))),
    localModelStop: (id: string, sender = -1) => {
      if (active?.id === id && active.sender === sender) active.controller.abort()
    }
  }
}
