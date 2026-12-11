import { useEffect, useState } from "react";

export type CopyResult = "copied" | "refused" | null;

export function useCopy() {
  const [result, setResult] = useState<CopyResult>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("refused");
    }
  };

  return { result, copy };
}
