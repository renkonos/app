import { cn } from "@renkonos/ui";
import * as React from "react";
import { SETTINGS_SECTIONS } from "./settings-sections";

export type { SettingsSectionId } from "./settings-sections";
export { SETTINGS_SECTIONS } from "./settings-sections";

type SettingsNavProps = {
  isAdmin: boolean;
};

/** Matches `scroll-mt-6` so the active section is the one pinned under the spy line. */
const SPY_OFFSET_PX = 24;

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "overlay"
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * Active section = last heading that has crossed the spy line. Tall sections
 * (Agent Tools) used to win forever under IntersectionObserver because a
 * negative `boundingClientRect.top` still counted as "topmost". Near the
 * scroll bottom we pin the last section so short trailing cards still light up.
 */
function useScrollSpy(ids: readonly string[]) {
  const [active, setActive] = React.useState<string>(ids[0] ?? "");
  const idsKey = ids.join("\0");

  React.useEffect(() => {
    const sectionIds = idsKey.split("\0").filter(Boolean);
    if (sectionIds.length === 0) return;

    const first = document.getElementById(sectionIds[0] ?? "");
    const root = findScrollParent(first);

    const resolveActive = () => {
      const offset = root
        ? root.getBoundingClientRect().top + SPY_OFFSET_PX
        : SPY_OFFSET_PX;

      let current = sectionIds[0] ?? "";
      for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= offset) current = id;
      }

      if (root) {
        const canScroll = root.scrollHeight > root.clientHeight + 1;
        const atBottom =
          canScroll &&
          root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
        if (atBottom) {
          current = sectionIds[sectionIds.length - 1] ?? current;
        }
      }

      setActive((prev) => (prev === current ? prev : current));
    };

    const target: HTMLElement | Window = root ?? window;
    target.addEventListener("scroll", resolveActive, { passive: true });
    window.addEventListener("resize", resolveActive);

    // Collapsing tool groups / async cards change content height without a
    // scroll event — re-resolve so the bottom pin stays honest.
    const resizeObserver =
      root && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(resolveActive)
        : null;
    if (root && resizeObserver) {
      resizeObserver.observe(root);
      if (first?.parentElement) resizeObserver.observe(first.parentElement);
    }

    resolveActive();

    return () => {
      target.removeEventListener("scroll", resolveActive);
      window.removeEventListener("resize", resolveActive);
      resizeObserver?.disconnect();
    };
  }, [idsKey]);

  return active;
}

export function SettingsNav({ isAdmin }: SettingsNavProps) {
  const sections = SETTINGS_SECTIONS.filter(
    (s) => !("adminOnly" in s && s.adminOnly) || isAdmin,
  );
  // Fresh array each render is fine — useScrollSpy keys on the joined ids.
  const active = useScrollSpy(sections.map((s) => s.id));

  return (
    <nav aria-label="Settings sections" className="p-2">
      <ul className="flex flex-col gap-0.5 border-l border-border/50">
        {sections.map((section) => {
          const isActive = active === section.id;
          return (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={isActive ? "true" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  document
                    .getElementById(section.id)
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                className={cn(
                  "-ml-px block border-l-2 py-1.5 pl-3 pr-2 text-sm transition-colors",
                  isActive
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {section.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
