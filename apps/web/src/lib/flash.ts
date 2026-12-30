const KEY = 'tf-flash';

/** Shows a message on the next page. For actions that end in a full page load. */
export function flash(message: string): void {
  try {
    sessionStorage.setItem(KEY, message);
  } catch {
    // Storage is blocked: the action worked, only its message is lost.
  }
}

export function takeFlash(): string | null {
  try {
    const message = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return message;
  } catch {
    return null;
  }
}
