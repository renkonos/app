/**
 * Safely copies text to the clipboard, with a fallback for non-secure HTTP contexts
 * (e.g. accessing a prod Linux box over HTTP IP/domain where navigator.clipboard is undefined)
 * or environments where Navigator Clipboard API permissions are restricted.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Try modern Navigator Clipboard API if available (requires Secure Context: HTTPS or localhost)
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g. unfocused window, permissions policy, etc.)
    }
  }

  // 2. Fallback for non-secure HTTP contexts (e.g. prod Linux host on http://<ip>:3000)
  if (typeof document !== "undefined") {
    try {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      // Prevent scrolling & layout shift
      textArea.style.position = "fixed";
      textArea.style.top = "0";
      textArea.style.left = "0";
      textArea.style.width = "2em";
      textArea.style.height = "2em";
      textArea.style.padding = "0";
      textArea.style.border = "none";
      textArea.style.outline = "none";
      textArea.style.boxShadow = "none";
      textArea.style.background = "transparent";
      textArea.style.opacity = "0";
      textArea.setAttribute("readonly", "");

      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      // Required for iOS Safari / Mobile webviews
      textArea.setSelectionRange(0, 999999);

      const successful = document.execCommand("copy");
      document.body.removeChild(textArea);
      if (successful) return true;
    } catch {
      return false;
    }
  }

  return false;
}
