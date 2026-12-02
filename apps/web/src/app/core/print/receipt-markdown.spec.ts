import { describe, expect, it } from 'vitest';
import { receiptMarkdown } from './receipt-markdown';

describe('receiptMarkdown', () => {
  it('keeps every line break and splits paragraphs on a blank line', () => {
    expect(receiptMarkdown('Calle 1\n28013 Madrid\n\nTel. 910 555 012')).toBe(
      '<p>Calle 1<br>28013 Madrid</p><p>Tel. 910 555 012</p>',
    );
  });

  it('draws bold and italics', () => {
    expect(receiptMarkdown('**Gracias** por *venir* y __volver__, _pronto_')).toBe(
      '<p><strong>Gracias</strong> por <em>venir</em> y <strong>volver</strong>, <em>pronto</em></p>',
    );
  });

  it('leaves underscores inside words and lone asterisks alone', () => {
    expect(receiptMarkdown('ref_de_producto 2 * 3')).toBe('<p>ref_de_producto 2 * 3</p>');
  });

  it('draws headings, lists and a rule as lines a roll can print', () => {
    expect(receiptMarkdown('# Horario\n- Lunes\n* Martes\n1. Uno\n---\nFin')).toBe(
      '<p class="md-h">Horario</p><p class="md-li">• Lunes</p><p class="md-li">• Martes</p>' +
        '<p class="md-li">1. Uno</p><hr><p>Fin</p>',
    );
  });

  it('escapes any HTML typed', () => {
    expect(receiptMarkdown('<script>x</script> & "y"')).toBe(
      '<p>&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;</p>',
    );
  });

  it('is empty for a blank text and reads Windows line ends', () => {
    expect(receiptMarkdown('  \n \n')).toBe('');
    expect(receiptMarkdown('a\r\nb')).toBe('<p>a<br>b</p>');
  });
});
