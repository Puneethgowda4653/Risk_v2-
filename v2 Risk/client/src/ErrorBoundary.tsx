import React from 'react';

/* Catches render-time errors so a bad record shows a recoverable message
   instead of unmounting the whole app into a blank page. */
export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('UI crashed:', error, info.componentStack);
  }

  reset = () => {
    // Drop locally cached state that may be what broke the render.
    ['risk_result_snapshot', 'risk_assessment_session'].forEach(k => localStorage.removeItem(k));
    window.location.href = window.location.pathname;
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'system-ui, sans-serif', textAlign: 'center' }}>
        <div style={{ maxWidth: 360 }}>
          <h2 style={{ margin: '0 0 8px' }}>Something went wrong</h2>
          <p style={{ margin: '0 0 16px', color: '#6b7280' }}>We couldn't display this page. Your saved data is safe.</p>
          <button onClick={this.reset} style={{ padding: '10px 18px', borderRadius: 8, border: 'none', background: '#1a56db', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Reload</button>
        </div>
      </div>
    );
  }
}
