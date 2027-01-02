import type React from 'react';

const SPLIT_KEY_RE = /^(proxies|proxy-groups|rule-providers|rules)\s*:/;

/**
 * Extracts the top-level base YAML section (everything before `proxies:` /
 * `proxy-groups:` / `rule-providers:` / `rules:`) from a compiled Clash YAML.
 */
export function extractYamlHeader(compiledYaml: string): string {
  if (!compiledYaml) return '';
  const lines = compiledYaml.split(/\r?\n/);
  const splitIdx = lines.findIndex((line) => SPLIT_KEY_RE.test(line));
  const headerLines = splitIdx >= 0 ? lines.slice(0, splitIdx) : lines;
  while (headerLines.length > 0 && headerLines[headerLines.length - 1].trim() === '') {
    headerLines.pop();
  }
  return headerLines.length > 0 ? `${headerLines.join('\n')}\n` : '';
}

/**
 * Inserts two spaces on Tab inside a YAML textarea instead of moving focus.
 */
export function handleYamlTabKeyDown(
  e: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  onChange: (next: string) => void,
): void {
  if (e.key !== 'Tab' || e.shiftKey) return;
  e.preventDefault();
  const el = e.currentTarget;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const next = `${value.slice(0, start)}  ${value.slice(end)}`;
  onChange(next);
  window.requestAnimationFrame(() => {
    el.selectionStart = start + 2;
    el.selectionEnd = start + 2;
  });
}
