import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected interface error.' };
  }

  componentDidCatch(error: Error) {
    console.error('RapidResQ X ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4F5F7] text-[#17191D] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 space-y-4 shadow-sm">
            <div className="flex items-center gap-3 text-[#E52B32]">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-base font-bold text-[#17191D]">Interface recovery required</h2>
            </div>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              A module encountered an unexpected error. Your operational data on the server remains intact.
            </p>
            <div className="text-xs font-mono text-[#4B5563] bg-[#F4F5F7] border border-slate-200 rounded p-3 break-words">
              {this.state.message}
            </div>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Command Center
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
