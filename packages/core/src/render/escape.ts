const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

const ESCAPE_PATTERN = /[&<>"]/g;

export function escapeHtml(text: string): string {
  return text.replace(ESCAPE_PATTERN, (char) => ESCAPE_MAP[char]!);
}
