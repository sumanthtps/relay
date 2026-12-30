import { isValidElement, memo, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import type { Parent, Root, RootContent } from 'mdast'
import { openBrowser } from './Browser'
import { looksLikePath, PathChip, openFile } from './files'
import { Diagram } from './Diagram'
import { api, getState, toast } from './store'

function safeUrl(url: string): string {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()
  return !scheme || ['http', 'https', 'mailto', 'tel', 'file'].includes(scheme) ? url : ''
}

function linkTitle(href?: string): string | undefined {
  if (!href) return undefined
  if (/^https?:/i.test(href)) return `${href}\nClick to open in Thunder's browser · ⌘-click for your default browser`
  return href.replace(/^file:\/\//, '')
}

export function followLink(href: string | undefined, base?: string, external = false): void {
  if (!href || href.startsWith('#')) return
  if (/^https?:\/\//i.test(href)) {
    if (external) void api.call('openExternal', href)
    else openBrowser(href)
    return
  }
  if (/^(mailto|tel):/i.test(href)) { void api.call('openExternal', href); return }
  let p = href.replace(/^file:\/\//i, '').replace(/[?#].*$/, '')
  try { p = decodeURIComponent(p) } catch { }
  if (!p) return
  if (base && !p.startsWith('/') && !p.startsWith('~')) p = `${base.replace(/\/$/, '')}/${p}`
  void api.call('resolvePath', getState().currentSessionId, p).then((abs) => {
    if (abs) openFile(abs)
    else toast(`Could not find ${p}`)
  })
}

function CodeBlock({ children, ...rest }: React.HTMLAttributes<HTMLPreElement>) {
  const inner = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : null
  const plain = <PlainBlock {...rest}>{children}</PlainBlock>
  return inner && /\blanguage-mermaid\b/.test(inner.className ?? '') ? <Diagram code={String(inner.children ?? '')}>{plain}</Diagram> : plain
}

function PlainBlock({ children, ...rest }: React.HTMLAttributes<HTMLPreElement>) {
  const copy = (e: React.MouseEvent<HTMLButtonElement>) => {
    const pre = (e.currentTarget.parentElement as HTMLElement).querySelector('pre')
    if (pre) void navigator.clipboard.writeText(pre.innerText)
  }
  return (
    <div className="codewrap">
      <button type="button" className="copybtn" onClick={copy} aria-label="Copy code">Copy</button>
      <pre {...rest}>{children}</pre>
    </div>
  )
}

function remarkReplyBreaks() {
  function preserveBreaks(node: Parent): void {
    node.children = node.children.flatMap<RootContent>((child) => {
      if (child.type === 'text' && child.value.includes('\n')) {
        return child.value.split('\n').flatMap<RootContent>((value, i) =>
          i ? [{ type: 'break' }, { type: 'text', value }] : [{ type: 'text', value }]
        )
      }
      if ('children' in child) preserveBreaks(child)
      return child
    })
  }
  return (tree: Root) => preserveBreaks(tree)
}

export const Markdown = memo(function Markdown({ text, base, reply }: { text: string; base?: string; reply?: boolean }) {
  return (
    <div className={reply ? 'md md-reply' : 'md'}>
      <ReactMarkdown
        remarkPlugins={reply ? [remarkGfm, remarkReplyBreaks] : [remarkGfm]}
        urlTransform={safeUrl}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          a: ({ href, children }) => (
            <a href={href} title={linkTitle(href)} onClick={(e) => { e.preventDefault(); followLink(href, base, e.metaKey) }}>
              {children}
            </a>
          ),
          pre: CodeBlock,
          table: ({ children }) => (
            <div className="tablewrap">
              <table>{children}</table>
            </div>
          ),
          img: ({ alt }) => <span>[{alt ?? 'image'}]</span>,
          code: ({ className, children, ...rest }) => {
            const t = String(children ?? '')
            if (!className && !t.includes('\n') && looksLikePath(t)) return <PathChip text={t} />
            return <code className={className} {...rest}>{children}</code>
          }
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
