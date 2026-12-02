/*
 * The small Markdown the free texts of a receipt understand (address, footer and the notes of the
 * gift receipt and the voucher), drawn as HTML for the thermal page. Only what a roll can show:
 * paragraphs and line breaks, bold and italics, headings (one size, bold), lists (each item a line
 * with a bullet or its number) and a dashed rule. Everything is escaped before any tag is added, so
 * no HTML typed by the user ever reaches the page.
 */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Text safe to put inside HTML: the five characters that could open a tag or an attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}

/** Bold (`**x**`, `__x__`) and italics (`*x*`, `_x_`) inside one line, already escaped. */
function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)(.+?)__(?![\w])/g, '$1<strong>$2</strong>')
    .replace(/\*(?=\S)([^*]+?)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_(?=\S)([^_]+?)_(?![\w])/g, '$1<em>$2</em>');
}

const HEADING = /^#{1,6}\s+(.*)$/;
const BULLET = /^[-*+]\s+(.*)$/;
const NUMBERED = /^(\d{1,3})[.)]\s+(.*)$/;
const RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;

/** One block of lines (no blank line inside) as HTML. */
function block(lines: string[]): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) out.push(`<p>${paragraph.join('<br>')}</p>`);
    paragraph = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (RULE.test(line)) {
      flush();
      out.push('<hr>');
    } else if (heading) {
      flush();
      out.push(`<p class="md-h">${inline(heading[1]!)}</p>`);
    } else if (bullet) {
      flush();
      out.push(`<p class="md-li">• ${inline(bullet[1]!)}</p>`);
    } else if (numbered) {
      flush();
      out.push(`<p class="md-li">${numbered[1]}. ${inline(numbered[2]!)}</p>`);
    } else {
      paragraph.push(inline(line));
    }
  }
  flush();
  return out.join('');
}

/**
 * The text as receipt HTML: blank lines split paragraphs and a single line break stays a break, so
 * what is typed in several lines prints in several lines. Empty for a blank text.
 */
export function receiptMarkdown(text: string): string {
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((part) => part.split('\n').filter((line) => line.trim() !== ''))
    .filter((lines) => lines.length > 0);
  return blocks.map(block).join('');
}
