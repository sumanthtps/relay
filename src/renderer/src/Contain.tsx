import { Component, type ReactNode } from 'react'

// An error while drawing one part stays in that part. Without this, React takes the whole window away.
// It starts afresh when `at` changes, such as when another page opens.
export class Contain extends Component<{ at?: unknown; name: string; quiet?: () => void; children: ReactNode }, { error?: Error; at?: unknown }> {
  state: { error?: Error; at?: unknown } = { at: this.props.at }
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }
  static getDerivedStateFromProps(props: { at?: unknown }, state: { at?: unknown }) {
    return props.at === state.at ? null : { at: props.at, error: undefined }
  }
  componentDidCatch() { this.props.quiet?.() }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.quiet) return null
    return <div className="contain" role="alert">
      <h2>{this.props.name} could not be shown</h2>
      <p>The rest of Thunder still works, and nothing was deleted.</p>
      <div><button type="button" className="btn pr" onClick={() => this.setState({ error: undefined })}>Try again</button>
        <button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(error.stack ?? error.message)}>Copy the error</button></div>
      <small>{error.message}</small>
    </div>
  }
}
