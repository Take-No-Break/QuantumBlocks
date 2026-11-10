// Contains rendering errors of the computed (Tier B) views, so a malformed or unexpected result shows
// a message in place of the view instead of unmounting the whole app.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

function Fallback({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="warning render-error" role="alert">
      <p>{t("compute.renderError")}</p>
      <p className="note" lang="en">
        {error.message}
      </p>
      <button type="button" onClick={onRetry}>
        {t("compute.renderRetry")}
      </button>
    </div>
  );
}

interface Props {
  readonly children: ReactNode;
  /** Changing this value (for example a new job id) clears a caught error. */
  readonly resetKey?: unknown;
}

interface State {
  readonly error: Error | undefined;
  readonly resetKey: unknown;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: undefined, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return Object.is(props.resetKey, state.resetKey) ? null : { error: undefined, resetKey: props.resetKey };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Rendering error in a computed view", error, info.componentStack);
  }

  override render() {
    if (this.state.error) return <Fallback error={this.state.error} onRetry={() => this.setState({ error: undefined })} />;
    return this.props.children;
  }
}
