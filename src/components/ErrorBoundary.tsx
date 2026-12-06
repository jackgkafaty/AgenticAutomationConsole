import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui/Button';
import { Callout } from './ui/Feedback';

interface Props {
  onReset: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Keeps a crash in one view from blanking the app and dropping the signed-in session. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('A view crashed:', error, info.componentStack);
  }

  reset = () => {
    this.setState({ error: null });
    this.props.onReset();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Callout
        tone="danger"
        live
        title="Something went wrong in this view"
        action={<Button onClick={this.reset}>Back to automations</Button>}
      >
        {this.state.error.message} You’re still signed in.
      </Callout>
    );
  }
}
