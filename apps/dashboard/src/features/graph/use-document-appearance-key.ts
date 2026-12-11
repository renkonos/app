import { useEffect, useState } from "react";
import { getDocumentAppearanceKey } from "./draw-graph-node-canvas";

/**
 * Tracks live `data-theme` + `.dark` on `<html>`. Color mode mutates
 * the document outside React render, so canvas / WebGPU color refresh
 * must key off the DOM — React theme state races ahead of CSS vars.
 */
export function useDocumentAppearanceKey(): string {
  const [key, setKey] = useState(getDocumentAppearanceKey);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      setKey(getDocumentAppearanceKey());
    };
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    sync();
    return () => observer.disconnect();
  }, []);

  return key;
}
