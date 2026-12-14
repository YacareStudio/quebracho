export type Platform = 'windows' | 'macos' | 'linux';

/** Host OS, detected once from the WebView (WebView2, WKWebView or WebKitGTK). */
export const platform: Platform = (() => {
  const raw = (typeof navigator !== 'undefined' ? navigator.platform : '').toLowerCase();
  if (raw.includes('win')) return 'windows';
  if (raw.includes('mac')) return 'macos';
  return 'linux';
})();

/** Monospace stack covering the fonts each OS ships by default. */
export const MONO_FONT_STACK =
  "'Cascadia Code', 'Fira Code', 'JetBrains Mono', Consolas, 'SF Mono', Menlo, " +
  "'DejaVu Sans Mono', 'Liberation Mono', 'Ubuntu Mono', 'Noto Sans Mono', 'Courier New', monospace";

/**
 * Render a shortcut written as `Ctrl+Shift+P` for the host OS: macOS shows the
 * native symbols (`⌘⇧P`), Linux/Windows keep `Ctrl+Shift+P`. Chords separated
 * by spaces (`Ctrl+K Ctrl+O`) are converted part by part.
 */
export function formatShortcut(shortcut: string, os: Platform = platform): string {
  if (os !== 'macos') return shortcut;
  const symbols: Record<string, string> = { ctrl: '⌘', cmd: '⌘', shift: '⇧', alt: '⌥', option: '⌥', enter: '↩' };
  return shortcut
    .split(' ')
    .map((chord) =>
      chord
        .split('+')
        .map((key) => symbols[key.toLowerCase()] ?? key)
        .join(''),
    )
    .join(' ');
}
