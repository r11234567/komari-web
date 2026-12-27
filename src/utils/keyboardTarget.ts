const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const EDITABLE_ROLES = new Set(["textbox", "searchbox", "combobox"]);

function isElementEditable(element: {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}): boolean {
  const tagName = (element.tagName ?? "").toUpperCase();
  if (EDITABLE_TAGS.has(tagName)) return true;
  if (element.isContentEditable) return true;
  const contentEditable = element.getAttribute?.("contenteditable");
  if (contentEditable !== null && contentEditable !== undefined && contentEditable.toLowerCase() !== "false") {
    return true;
  }
  const role = element.getAttribute?.("role")?.toLowerCase();
  if (role && EDITABLE_ROLES.has(role)) return true;
  if (
    element.closest?.(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]',
    )
  ) {
    return true;
  }
  return false;
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  return isElementEditable(target as Parameters<typeof isElementEditable>[0]);
}

export function isEditableKeyboardEvent(event: {
  target: EventTarget | null;
  composedPath?: () => EventTarget[];
}): boolean {
  const path = event.composedPath?.();
  if (Array.isArray(path) && path.length > 0) {
    return path.some((entry) => isEditableKeyboardTarget(entry));
  }
  return isEditableKeyboardTarget(event.target);
}
