import { type ReactNode, useEffect, useRef, useState } from "react";
import { findPassage } from "~/lib/cited-passage";

/** Styled by `::highlight(cited-passage)` in `styles.css`. */
const HIGHLIGHT = "cited-passage";

/** Room above the passage, so it does not start at the very edge. */
const LEAD_PX = 48;

const textNodesIn = (root: Node): Text[] => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
};

const passageRange = (root: Node, passage: string): Range | undefined => {
  const nodes = textNodesIn(root);
  const span = findPassage(nodes.map(({ data }) => data).join(""), passage);
  if (!span) return undefined;
  const range = document.createRange();
  let offset = 0;
  for (const node of nodes) {
    const next = offset + node.length;
    if (span.start >= offset && span.start < next) {
      range.setStart(node, span.start - offset);
    }
    if (span.end > offset && span.end <= next) {
      range.setEnd(node, span.end - offset);
      return range;
    }
    offset = next;
  }
  return undefined;
};

const scrollBoxOf = (range: Range, root: HTMLElement): HTMLElement => {
  let el = range.startContainer.parentElement;
  while (el && el !== root) {
    const isScrollable = /auto|scroll/.test(getComputedStyle(el).overflowY);
    if (isScrollable && el.scrollHeight > el.clientHeight) return el;
    el = el.parentElement;
  }
  return root;
};

const scrollToPassage = (range: Range, root: HTMLElement): void => {
  const box = scrollBoxOf(range, root);
  box.scrollTop +=
    range.getBoundingClientRect().top -
    box.getBoundingClientRect().top -
    LEAD_PX;
  box.scrollIntoView({ block: "center" });
};

type CitedPassageViewProps = {
  passage: string | null;
  children: ReactNode;
};

/**
 * Marks the cited passage in the content it wraps and scrolls to it once. The
 * mark is a CSS highlight, so it works on any rendered view without a change to
 * its elements. Key it by view: another view is another place to scroll to.
 */
export function CitedPassageView({ passage, children }: CitedPassageViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [isFound, setIsFound] = useState<boolean>();

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let hasScrolled = false;
    const mark = () => {
      const range = passage ? passageRange(root, passage) : undefined;
      setIsFound(range !== undefined);
      if (!range) return;
      CSS.highlights?.set(HIGHLIGHT, new Highlight(range));
      if (hasScrolled) return;
      hasScrolled = true;
      scrollToPassage(range, root);
    };
    mark();
    // Syntax colours and diagrams replace their elements after the first paint.
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      CSS.highlights?.delete(HIGHLIGHT);
    };
  }, [passage]);

  return (
    <div className="space-y-2">
      <p role="status" className="text-xs text-muted-foreground">
        {isFound === undefined
          ? null
          : isFound
            ? "The cited passage is highlighted."
            : "The cited passage was not found in this view."}
      </p>
      <div ref={rootRef}>{children}</div>
    </div>
  );
}
