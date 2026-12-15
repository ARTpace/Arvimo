/** Portal controls must copy through their owning window, which may differ from this module's iframe. */
export async function copyTextToClipboard(text: string, ownerDocument: Document): Promise<void> {
  const clipboard = ownerDocument.defaultView?.navigator.clipboard;
  if (clipboard) {
    try {
      await clipboard.writeText(text);
      return;
    } catch {
      // WebViews may deny the asynchronous API even in the focused document.
    }
  }

  const previousFocus = ownerDocument.activeElement as HTMLElement | null;
  const input = ownerDocument.createElement('textarea');
  input.value = text;
  input.readOnly = true;
  input.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none';
  // A modal dialog makes nodes outside it inert, including temporary copy inputs.
  const container = previousFocus?.closest('dialog[open]') ?? ownerDocument.body;
  container.appendChild(input);
  try {
    input.focus({ preventScroll: true });
    input.select();
    if (!ownerDocument.execCommand('copy')) throw new Error('Clipboard unavailable');
  } finally {
    input.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}
