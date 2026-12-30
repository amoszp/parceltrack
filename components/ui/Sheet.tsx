'use client';
import { memo, useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';

interface Props {
  open: boolean;
  /** Called for backdrop taps, the close button and Escape. */
  onRequestClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Pinned under the scrollable body (primary actions). */
  footer?: React.ReactNode;
  /** Pinned above the body, under the title (banners). */
  banner?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Bottom sheet used for every dialog in the app.
 *
 * Opening and closing are CSS animations (.sheet-* in globals.css), not Framer
 * Motion: its fade of the full-screen backdrop flickered on the iPhone at the
 * start and the end.
 */
export function Sheet(props: Props) {
  const { open, onRequestClose } = props;
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);

  // Gone once it has slid away. The timer covers an animation that never ends.
  useEffect(() => {
    if (open || !shown) return;
    const t = setTimeout(() => setShown(false), 350);
    return () => clearTimeout(t);
  }, [open, shown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onRequestClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onRequestClose]);

  if (!shown) return null;
  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center ${open ? 'sheet-in' : 'sheet-out'}`}
      onAnimationEnd={e => { if (!open && e.animationName === 'sheet-down') setShown(false); }}
    >
      <SheetView {...props} />
    </div>
  );
}

/** While it closes it keeps what it showed: by then the caller may have nothing left to show. */
const SheetView = memo(function SheetView({ onRequestClose, title, subtitle, footer, banner, children }: Props) {
  const titleId = useId();
  return (
    <>
      <div
        className="sheet-backdrop absolute inset-0"
        style={{ background: 'rgba(3,5,10,0.66)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
        onClick={onRequestClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="sheet-panel relative w-full max-w-lg flex flex-col rounded-t-[28px]"
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderBottom: 'none',
          boxShadow: 'var(--shadow-sheet)',
          maxHeight: 'calc(100dvh - max(24px, env(safe-area-inset-top)))',
        }}
      >
        <div className="flex-shrink-0 pt-2.5 flex justify-center" aria-hidden>
          <div className="w-9 h-1 rounded-full" style={{ background: 'var(--border)' }} />
        </div>

        <div className="flex-shrink-0 flex items-start justify-between gap-3 pl-6 pr-3 pt-3 pb-3">
          <div className="min-w-0 pt-1.5">
            <h2 id={titleId} className="font-semibold text-[17px] leading-tight truncate" style={{ color: 'var(--text-primary)' }}>
              {title}
            </h2>
            {subtitle && <div className="text-[13px] mt-1" style={{ color: 'var(--text-muted)' }}>{subtitle}</div>}
          </div>
          <button type="button" onClick={onRequestClose} className="icon-btn flex-shrink-0" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {banner}

        <div className="flex-1 overflow-y-auto px-6 pb-4 no-scrollbar">{children}</div>

        {footer && (
          <div
            className="flex-shrink-0 px-6 pt-3"
            style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))', borderTop: '1px solid var(--border-subtle)' }}
          >
            {footer}
          </div>
        )}
      </div>
    </>
  );
}, (_, next) => !next.open);
