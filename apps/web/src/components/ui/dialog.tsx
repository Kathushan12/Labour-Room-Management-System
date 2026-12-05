import * as React from 'react';
import { cn } from '../../lib/utils.js';
import { X } from 'lucide-react';

interface DialogContextType {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DialogContext = React.createContext<DialogContextType | null>(null);

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

export const Dialog: React.FC<DialogProps> = ({ open, onOpenChange, children }) => {
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        onOpenChange(false);
      }
    };
    if (open) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onOpenChange]);

  return <DialogContext.Provider value={{ open, onOpenChange }}>{children}</DialogContext.Provider>;
};

// Desktop widths, written out in full so Tailwind generates them. Phones always get a full-screen sheet.
const dialogSizes = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
  '2xl': 'sm:max-w-2xl',
} as const;

export type DialogSize = keyof typeof dialogSizes;

export interface DialogContentProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: DialogSize;
}

export const DialogContent: React.FC<DialogContentProps> = ({
  className,
  children,
  size = 'lg',
  ...props
}) => {
  const context = React.useContext(DialogContext);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const isOpen = !!context?.open;

  // Move focus into the dialog, keep Tab inside it, and give focus back to the opener on close.
  React.useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusables = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null);
    const first = focusables().find((el) => el.getAttribute('aria-label') !== 'Close dialog');
    (first ?? panel)?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus?.();
    };
  }, [isOpen]);

  if (!context || !context.open) return null;

  // The header stays fixed above the scrolling body; everything else scrolls.
  const parts = React.Children.toArray(children);
  const isHeader = (child: React.ReactNode) =>
    React.isValidElement(child) && child.type === DialogHeader;
  const header = parts.filter(isHeader);
  const body = parts.filter((child) => !isHeader(child));

  return (
    <div
      className="fixed inset-0 z-50 !m-0 flex items-stretch justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity"
        onClick={() => context.onOpenChange(false)}
        aria-hidden="true"
      />
      {/* Modal Dialog Content */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          'relative z-50 flex h-full max-h-[100dvh] w-full min-w-0 flex-col overflow-hidden bg-white pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] shadow-xl outline-none animate-in fade-in-0 sm:h-auto sm:max-h-[90dvh] sm:rounded-xl sm:border sm:border-border sm:py-6 sm:zoom-in-95',
          dialogSizes[size],
          className,
        )}
        {...props}
      >
        <button
          onClick={() => context.onOpenChange(false)}
          className="absolute right-1 top-[calc(max(1rem,env(safe-area-inset-top))-0.75rem)] z-20 flex h-11 w-11 items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring sm:right-3 sm:top-3 sm:h-9 sm:w-9"
          aria-label="Close dialog"
        >
          <X className="h-4 w-4" />
        </button>
        {header.length > 0 && <div className="shrink-0 px-4 sm:px-6">{header}</div>}
        <div className="flex min-h-0 flex-auto flex-col overflow-y-auto overscroll-contain px-4 sm:px-6 [&>*]:shrink-0 [&>form>*]:shrink-0 [&>form]:flex [&>form]:flex-auto [&>form]:flex-col">
          {body}
        </div>
      </div>
    </div>
  );
};

export const DialogHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  ...props
}) => (
  <div className={cn('flex flex-col space-y-1.5 pr-10 text-left mb-4', className)} {...props} />
);

export const DialogTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  className,
  ...props
}) => (
  <h2
    className={cn('text-lg font-semibold leading-none tracking-tight text-slate-900', className)}
    {...props}
  />
);

export const DialogDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  className,
  ...props
}) => <p className={cn('text-sm text-muted-foreground', className)} {...props} />;

// The spacer, not mt-auto on the footer, pushes it to the bottom: a caller's space-y-* margin
// would override mt-auto. !mt-0 keeps that margin from adding to the spacer's 1rem gap.
export const DialogFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  ...props
}) => (
  <>
    <div aria-hidden="true" className="!mt-0 min-h-4 flex-auto" />
    <div
      className={cn(
        'sticky bottom-0 z-10 -mx-4 !mt-0 flex shrink-0 flex-col-reverse gap-2 border-t border-slate-200 bg-white px-4 pt-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6 sm:pt-4 [&>button]:w-full sm:[&>button]:w-auto',
        className,
      )}
      {...props}
    />
  </>
);
