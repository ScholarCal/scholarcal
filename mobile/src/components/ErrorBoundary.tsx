import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * The last thing between a render-time throw and a permanently blank app.
 *
 * Without one, any error thrown during render unmounts the whole React tree to
 * a white screen that survives backgrounding — the app looks dead and the only
 * way out is to force-quit, which a tester reports as "it broke and stayed
 * broken". A caught error at least says so and offers a way back.
 *
 * Reload rather than "try again": by the time render has thrown, the state that
 * produced it is still there, and re-rendering the same tree reproduces it
 * immediately. Reloading the web view rebuilds from persisted state instead.
 */
type Props = { children: ReactNode }
type State = { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Kept as a warning so it reaches the Safari inspector during a beta,
    // where it is often the only record of what a tester hit.
    console.warn('[mobile] unhandled render error', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="safe-page error-page">
        <h1>Something went wrong</h1>
        <p className="muted">
          ScholarCal hit an unexpected error. Your calendar, notes and meetings are safe on
          the server — reopening should pick up where you left off.
        </p>
        <p className="error-page-detail">{this.state.error.message}</p>
        <button className="button primary" onClick={() => window.location.reload()}>
          Reload ScholarCal
        </button>
      </main>
    )
  }
}
