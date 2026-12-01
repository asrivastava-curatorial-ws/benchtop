/** Public links need Pascal's server; here the Share button explains what to do instead. */
import { useEffect, useRef } from 'react';

interface SharePanelProps {
  sceneId: string;
  anchorRef: { current: HTMLElement | null };
  onClose: () => void;
}

export function SharePanel({ onClose }: SharePanelProps) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !panel.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [onClose]);
  return (
    <div ref={panel} role="dialog" aria-label="Share" className="absolute top-12 right-4 z-50 w-72 rounded-xl border border-border bg-popover p-4 text-popover-foreground text-sm shadow-lg">
      <p className="font-medium">Sharing needs Pascal's server</p>
      <p className="mt-2 text-muted-foreground">
        In Benchtop your projects stay on this computer. To pass one on, export it from the editor's menu and send the file, or open it in Pascal's own hosted or self-hosted editor to make a public link.
      </p>
      <button type="button" className="mt-3 rounded-full border border-border px-3 py-1" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
