export async function copyTextToClipboard(text: string): Promise<void> {
  const fallback = () => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-1000px";
    textarea.style.left = "-1000px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } finally {
      document.body.removeChild(textarea);
    }
    if (!copied) throw new Error("Clipboard copy failed.");
  };

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Permission or insecure-context failure: try the legacy fallback.
    }
  }
  if (typeof document === "undefined") {
    throw new Error("Clipboard is unavailable.");
  }
  fallback();
}
