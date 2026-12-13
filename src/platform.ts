/**
 * Differences between the platforms Staring runs on: shortcut notation and
 * the name of the file manager.
 *
 * The webview's user agent names the platform: WebKit on macOS says
 * "Macintosh", WebView2 says "Windows", and WebKitGTK says "Linux" or "X11".
 */

export type Platform = "macos" | "windows" | "linux";

export function detectPlatform(userAgent: string): Platform {
  if (/Mac/i.test(userAgent)) return "macos";
  if (/Win/i.test(userAgent)) return "windows";
  return "linux";
}

export const PLATFORM: Platform =
  typeof navigator === "undefined" ? "macos" : detectPlatform(navigator.userAgent);

const MODIFIERS: Record<string, string> = { "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "⌘": "Ctrl" };
const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift"];

/**
 * Formats a shortcut written in Mac notation (`⇧⌘R`) for the platform. The
 * Command key maps to Ctrl elsewhere, matching the key handler, which accepts
 * either: `⇧⌘R` becomes `Ctrl+Shift+R` on Windows and Linux.
 */
export function formatShortcut(shortcut: string, platform: Platform = PLATFORM): string {
  if (platform === "macos") return shortcut;
  const modifiers = new Set<string>();
  let key = "";
  for (const character of shortcut) {
    const modifier = MODIFIERS[character];
    if (modifier) modifiers.add(modifier);
    else key += character;
  }
  if (modifiers.size === 0) return shortcut;
  const ordered = MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier));
  return [...ordered, key.length === 1 ? key.toUpperCase() : key].join("+");
}

/** `label (shortcut)`, for tooltips and help text. */
export function withShortcut(label: string, shortcut: string, platform: Platform = PLATFORM): string {
  return `${label} (${formatShortcut(shortcut, platform)})`;
}

/** The command that shows an item in the system file manager. */
export function revealLabel(platform: Platform = PLATFORM): string {
  switch (platform) {
    case "macos":
      return "Reveal in Finder";
    case "windows":
      return "Show in File Explorer";
    case "linux":
      return "Show in Files";
  }
}
