// Which chat wrote each line of a file.
export interface LineChat { planId: string; sessionId: string; title: string; model: string; at: number; asked: string; said: string; gone: boolean }
export interface FileLines { chats: LineChat[]; of: (number | null)[] }
