import { Component, type ReactNode } from 'react'

/** A page that fails while drawing shows this instead of leaving the screen empty; the rest of the app keeps working. */
export class PageGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) { return { error } }

  componentDidCatch(error: Error) { console.error('Page failed:', error) }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="card mx-auto max-w-xl p-5">
        <div className="card-title">This page stopped working</div>
        <p className="muted mt-2 text-sm">Something went wrong while showing it. Your data is safe. Try again, or reload the app.</p>
        <p className="muted mt-2 break-words text-xs">{this.state.error.message}</p>
        <div className="mt-4 flex gap-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => this.setState({ error: null })}>Try again</button>
          <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    )
  }
}
