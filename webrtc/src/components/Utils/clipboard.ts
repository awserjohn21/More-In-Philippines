/**
 * Copies text to the clipboard, falling back to a hidden-textarea + `execCommand` when the
 * async Clipboard API is unavailable or rejects — e.g. a non-secure-context LAN dev session
 * (`npm run lan`, plain HTTP), or a mobile browser that doesn't expose `navigator.clipboard`.
 * Returns whether the copy actually succeeded, so callers can show an accurate confirmation.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy fallback below.
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
