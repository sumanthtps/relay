export const diaVisionModels = ['haiku', 'sonnet', 'gpt-6-luna'] as const
export type DiaVisionModel = (typeof diaVisionModels)[number]

export interface DiaAnswerTurn {
  prompt: string
  reply: string
}
