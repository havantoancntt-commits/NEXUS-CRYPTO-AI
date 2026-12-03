import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error',
    };
  }

  override componentDidCatch(error: Error) {
    console.error('[NEXUS ErrorBoundary]', error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0A0908] text-stone-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-rose-500/40 bg-[#12100E] p-6 space-y-4 text-center">
            <AlertTriangle className="w-9 h-9 text-rose-400 mx-auto" />
            <h1 className="text-lg font-bold text-stone-100">
              NEXUS Interface Recovery
            </h1>
            <p className="text-xs text-stone-400 leading-relaxed">
              An unexpected UI rendering error occurred. Market streams remain protected.
            </p>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5 text-[11px] font-mono text-rose-300 break-words">
              {this.state.errorMessage}
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry View</span>
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold"
              >
                Reload Platform
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
