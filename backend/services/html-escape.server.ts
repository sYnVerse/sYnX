function toEmailText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/**
 * Escape user-controlled strings for safe interpolation into HTML email templates.
 */
export function escapeHtml(value: unknown): string {
  return toEmailText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Build the HTML body for a reminder email (Escaped). */
export function buildReminderEmailHtml(reminderText: unknown): string {
  return `<p>${escapeHtml(reminderText)}</p>`;
}

/**
 * Sanitize a subject line: HTML-escape and collapse control/newline characters
 * so user-controlled list titles cannot inject headers or markup.
 */
export function sanitizeEmailSubject(subject: unknown, fallback = 'Reminder'): string {
  const raw = toEmailText(subject)
    // Control characters are matched on purpose so they can be stripped from subjects.
    // eslint-disable-next-line no-control-regex
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
  return escapeHtml(raw || fallback).slice(0, 200);
}
