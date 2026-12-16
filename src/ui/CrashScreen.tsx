// The last resort: without it, an error while drawing leaves an empty page.
import { Component, type ReactNode } from 'react';
import { ISSUES_URL } from '../config';
import { Button, CopyLine } from './kit';

export class CrashScreen extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-[460px]">
          <h1 className="text-[24px] font-semibold tracking-[-0.03em]">Keywright stopped working</h1>
          <p className="mb-5 mt-2 text-[13.5px] leading-relaxed text-fg-2">Reload the page to start again. If it keeps happening, send this message along with your keyboard’s name.</p>
          <CopyLine text={`${error.name}: ${error.message}`} />
          <div className="mt-5 flex gap-2">
            <Button tone="primary" onClick={() => { location.hash = ''; location.reload(); }}>Reload</Button>
            {ISSUES_URL && <a href={ISSUES_URL} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-full px-4 text-[13.5px] font-medium text-fg-2 hover:bg-ink/[0.06] hover:text-fg">Report it on GitHub</a>}
          </div>
        </div>
      </div>
    );
  }
}
