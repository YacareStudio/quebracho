import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useStore } from '../store';
import { t } from '../i18n';

interface Props {
  /** Panel name, shown in the log to tell boundaries apart. */
  name: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Keeps an exception inside one panel from blanking the whole window: the
 * panel shows the error with "Retry" (remount) and "Copy error".
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[quebracho] panel "${this.props.name}" crashed:`, error, info.componentStack);
  }

  private retry = () => this.setState({ error: null });

  private copy = () => {
    const { error } = this.state;
    if (!error) return;
    const text = `${this.props.name}: ${error.name}: ${error.message}\n${error.stack ?? ''}`;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const lang = useStore.getState().uiLanguage;
    return (
      <div role="alert" className="h-full w-full flex flex-col items-center justify-center gap-3 p-4 text-center text-[12px] text-quebracho-text">
        <AlertTriangle size={22} className="text-[#FBBF24]" aria-hidden />
        <div className="text-quebracho-text-strong text-[13px]">{t(lang, 'errorBoundary.title')}</div>
        <div className="text-quebracho-text-dim max-w-[420px]">{t(lang, 'errorBoundary.description')}</div>
        <code className="max-w-full overflow-auto rounded bg-quebracho-input px-2 py-1 text-[11px] select-text">
          {error.message}
        </code>
        <div className="flex gap-2">
          <button type="button" onClick={this.retry} className="rounded px-3 py-1 bg-quebracho-accent text-white hover:opacity-90">
            {t(lang, 'errorBoundary.retry')}
          </button>
          <button type="button" onClick={this.copy} className="rounded px-3 py-1 border border-quebracho-border hover:bg-quebracho-hover">
            {t(lang, 'errorBoundary.copy')}
          </button>
        </div>
      </div>
    );
  }
}
