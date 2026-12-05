import React, { useEffect, useRef, useState } from 'react';

interface ScrollableTableProps {
  label: string;
  children: React.ReactNode;
}

// Wide tables scroll inside their card on phones; a hint and an edge fade show there is more.
export const ScrollableTable: React.FC<ScrollableTableProps> = ({ label, children }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  const [atEnd, setAtEnd] = useState(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      setScrollable(max > 1);
      setAtEnd(el.scrollLeft >= max - 1);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, []);

  return (
    <div data-scroll-table>
      {scrollable && (
        <p
          data-scroll-hint
          aria-hidden="true"
          className="mb-1 text-right text-[11px] font-medium text-slate-600"
        >
          Scroll for more columns →
        </p>
      )}
      <div className="relative">
        <div
          ref={scrollRef}
          role="region"
          aria-label={label}
          tabIndex={scrollable ? 0 : undefined}
          className="overflow-x-auto overscroll-x-contain"
        >
          {children}
        </div>
        {scrollable && !atEnd && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-white to-transparent"
          />
        )}
      </div>
    </div>
  );
};
