// What Thunder offers to connect. Checked on 24 December 2026. Kept free of Node, so the page can read it too.
export type Server = { url: string } | { command: string[] }
type Way = 'server' | 'account' | null

export interface CatalogApp {
  id: string
  label: string
  group: string
  server?: Server
  /** How each tool gets it: its own server, the person's account on the web, or not at all. */
  claude: Way
  codex: Way
  note?: string
}

const url = (id: string, label: string, group: string, address: string): CatalogApp => ({ id, label, group, server: { url: address }, claude: 'server', codex: 'server' })
const account = (id: string, label: string, group: string, note?: string): CatalogApp => ({ id, label, group, claude: 'account', codex: 'account', ...(note ? { note } : {}) })
const inDrive = (id: string, label: string): CatalogApp => ({ id, label, group: 'Google', claude: 'account', codex: null, note: 'In Codex, Google Drive covers it.' })
const UNSURE = 'Not confirmed for Codex yet.'

export const CATALOG: CatalogApp[] = [
  { id: 'github', label: 'GitHub', group: 'Start here', server: { url: 'https://api.githubcopilot.com/mcp/' }, claude: 'server', codex: 'account', note: 'Not confirmed for Claude yet.' },
  account('slack', 'Slack', 'Start here'),
  url('notion', 'Notion', 'Start here', 'https://mcp.notion.com/mcp'),
  url('linear', 'Linear', 'Start here', 'https://mcp.linear.app/mcp'),
  { id: 'chrome', label: 'Chrome', group: 'Start here', server: { command: ['npx', '-y', 'chrome-devtools-mcp@latest'] }, claude: 'server', codex: 'server' },
  account('gmail', 'Gmail', 'Google'),
  account('google-calendar', 'Google Calendar', 'Google'),
  account('google-drive', 'Google Drive', 'Google'),
  inDrive('google-docs', 'Google Docs'),
  inDrive('google-sheets', 'Google Sheets'),
  inDrive('google-slides', 'Google Slides'),
  account('asana', 'Asana', 'Planning and meetings', UNSURE),
  url('atlassian', 'Atlassian', 'Planning and meetings', 'https://mcp.atlassian.com/v2/mcp'),
  url('clickup', 'ClickUp', 'Planning and meetings', 'https://mcp.clickup.com/mcp'),
  url('miro', 'Miro', 'Planning and meetings', 'https://mcp.miro.com/'),
  url('todoist', 'Todoist', 'Planning and meetings', 'https://ai.todoist.net/mcp'),
  account('zoom', 'Zoom', 'Planning and meetings', UNSURE),
  url('cloudflare', 'Cloudflare', 'Building', 'https://mcp.cloudflare.com/mcp'),
  url('netlify', 'Netlify', 'Building', 'https://mcp.netlify.com/mcp'),
  url('posthog', 'PostHog', 'Building', 'https://mcp.posthog.com/mcp'),
  url('sentry', 'Sentry', 'Building', 'https://mcp.sentry.dev/mcp'),
  url('supabase', 'Supabase', 'Building', 'https://mcp.supabase.com/mcp'),
  url('vercel', 'Vercel', 'Building', 'https://mcp.vercel.com'),
  url('airtable', 'Airtable', 'Files, design and data', 'https://mcp.airtable.com/mcp'),
  url('canva', 'Canva', 'Files, design and data', 'https://mcp.canva.com/mcp'),
  url('dropbox', 'Dropbox', 'Files, design and data', 'https://mcp.dropbox.com/mcp'),
  url('figma', 'Figma', 'Files, design and data', 'https://mcp.figma.com/mcp'),
  account('hubspot', 'HubSpot', 'Customers and money', UNSURE),
  url('intercom', 'Intercom', 'Customers and money', 'https://mcp.intercom.com/mcp'),
  account('stripe', 'Stripe', 'Customers and money', UNSURE)
]
