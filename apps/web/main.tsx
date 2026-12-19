import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

class Recovery extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="rk-recovery" role="alert">
        <h1>Rinkie couldn’t display this window</h1>
        <p>Reload to reconnect to your conversations and check ongoing work.</p>
        <button type="button" onClick={() => location.reload()}>
          Reload window
        </button>
      </main>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <Recovery>
    <App />
  </Recovery>,
)
