import { cn } from "@renkonos/ui";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useShellScroll } from "./shell";

interface PageHeaderProps {
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

type CompactPageHeaderRailProps = {
  readonly title: string;
  readonly children?: React.ReactNode;
  readonly onScrollTop: () => void;
};

const CompactPageHeaderRail = ({
  title,
  children,
  onScrollTop,
}: CompactPageHeaderRailProps) => (
  <div className="pointer-events-auto flex h-8 shrink-0 items-center border-b border-sidebar-border bg-sidebar/95 backdrop-blur-sm">
    <div className="mx-auto flex h-full w-full max-w-7xl items-center justify-between gap-2 px-6 lg:px-10">
      <button
        type="button"
        onClick={onScrollTop}
        title="Scroll to top"
        className="min-w-0 cursor-pointer truncate font-mono text-[11px] font-medium uppercase tracking-widest text-muted-foreground hover:text-foreground"
      >
        {title}
      </button>
      {children && (
        <div className="flex shrink-0 items-center gap-1.5 [&_a]:h-6 [&_a]:px-2 [&_a]:text-xs [&_button]:h-6 [&_button]:px-2 [&_button]:text-xs">
          {children}
        </div>
      )}
    </div>
  </div>
);

export const PageHeader = ({
  title,
  description,
  children,
  className,
}: PageHeaderProps) => {
  const { scrollContainer, compactHeaderSlot } = useShellScroll();
  const headerRef = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    const el = headerRef.current;
    if (!el || !scrollContainer) {
      setFolded(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        const rootTop = entry.rootBounds?.top ?? 0;
        setFolded(
          !entry.isIntersecting &&
            entry.boundingClientRect.bottom <= rootTop + 1,
        );
      },
      { root: scrollContainer, threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollContainer]);

  return (
    <>
      <div
        ref={headerRef}
        className={cn(
          "flex flex-col gap-2 border-b border-border/60 pb-6 md:flex-row md:items-end md:justify-between",
          className,
        )}
      >
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-3xl font-medium tracking-tight text-foreground md:text-4xl">
            {title}
          </h1>
          {description && (
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {children && (
          <div className="mt-2 flex items-center gap-2 md:mt-0">{children}</div>
        )}
      </div>
      {folded &&
        compactHeaderSlot &&
        createPortal(
          <CompactPageHeaderRail
            title={title}
            onScrollTop={() =>
              scrollContainer?.scrollTo({ top: 0, behavior: "smooth" })
            }
          >
            {children}
          </CompactPageHeaderRail>,
          compactHeaderSlot,
        )}
    </>
  );
};

interface SectionHeaderProps {
  title: string;
  description?: string;
  className?: string;
}

export const SectionHeader = ({
  title,
  description,
  className,
}: SectionHeaderProps) => (
  <div className={cn("flex flex-col gap-1", className)}>
    <h2 className="font-display text-xl font-medium tracking-tight text-foreground">
      {title}
    </h2>
    {description && (
      <p className="text-sm text-muted-foreground">{description}</p>
    )}
  </div>
);
