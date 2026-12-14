import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { api } from './store'
import { looksLikePath, PathChip } from './files'

function CodeBlock({ children, ...rest }: React.HTMLAttributes<HTMLPreElement>) {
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

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault()
                if (href && /^https?:\/\//.test(href)) void api.call('openExternal', href)
              }}
            >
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
