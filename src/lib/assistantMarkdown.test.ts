import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssistantMarkdown } from '../components/AssistantMarkdown';
import {
  markdownToPlainText,
  parseInlineMarkdown,
  parseMarkdownBlocks
} from './assistantMarkdown';

describe('parseInlineMarkdown', () => {
  it('parses bold, italic, bold-italic, strikethrough, and inline code', () => {
    expect(parseInlineMarkdown('**Hong Kong** and *Macau* and ***both***')).toEqual([
      { type: 'strong', children: [{ type: 'text', text: 'Hong Kong' }] },
      { type: 'text', text: ' and ' },
      { type: 'em', children: [{ type: 'text', text: 'Macau' }] },
      { type: 'text', text: ' and ' },
      {
        type: 'strong',
        children: [{ type: 'em', children: [{ type: 'text', text: 'both' }] }]
      }
    ]);

    expect(parseInlineMarkdown('~~old~~ `TG603` __bold__ _italic_')).toEqual([
      { type: 'del', children: [{ type: 'text', text: 'old' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'TG603' },
      { type: 'text', text: ' ' },
      { type: 'strong', children: [{ type: 'text', text: 'bold' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'italic' }] }
    ]);
  });

  it('handles nested italic inside bold including trailing triple asterisk', () => {
    expect(parseInlineMarkdown('**Dinner at *Bar Leone***')).toEqual([
      {
        type: 'strong',
        children: [
          { type: 'text', text: 'Dinner at ' },
          { type: 'em', children: [{ type: 'text', text: 'Bar Leone' }] }
        ]
      }
    ]);
  });

  it('preserves literal asterisks, underscores in identifiers, and escaped characters', () => {
    expect(parseInlineMarkdown('2 * 3 = 6 and 5* hotel')).toEqual([
      { type: 'text', text: '2 * 3 = 6 and 5* hotel' }
    ]);

    expect(parseInlineMarkdown('field item_id and add_plan_name')).toEqual([
      { type: 'text', text: 'field item_id and add_plan_name' }
    ]);

    expect(parseInlineMarkdown('\\*literal\\* and \\`code\\`')).toEqual([
      { type: 'text', text: '*literal* and `code`' }
    ]);
  });

  it('parses safe http(s) links and strips unsafe javascript:/data: links', () => {
    expect(parseInlineMarkdown('See [**Peak Tram**](https://www.thepeak.com.hk/) now')).toEqual([
      { type: 'text', text: 'See ' },
      {
        type: 'link',
        href: 'https://www.thepeak.com.hk/',
        children: [{ type: 'strong', children: [{ type: 'text', text: 'Peak Tram' }] }]
      },
      { type: 'text', text: ' now' }
    ]);

    expect(parseInlineMarkdown('Click [here](javascript:alert(1)) safely')).toEqual([
      { type: 'text', text: 'Click here safely' }
    ]);

    expect(parseInlineMarkdown('Visit https://example.com/hong-kong.')).toEqual([
      { type: 'text', text: 'Visit ' },
      {
        type: 'link',
        href: 'https://example.com/hong-kong',
        children: [{ type: 'text', text: 'https://example.com/hong-kong' }]
      },
      { type: 'text', text: '.' }
    ]);
  });
});

describe('parseMarkdownBlocks', () => {
  it('parses typical Gemini travel itinerary response with headings, bullets, and nested lists', () => {
    const reply = [
      '### Hong Kong Schedule',
      '',
      'Here is what you have planned:',
      '',
      '* **Tue Jan 5:** Arrive at HKG',
      '  * Take Airport Express to Central',
      '  * Check in at *The Upper House*',
      '* **Wed Jan 6:** Victoria Peak & Star Ferry',
      '',
      '1. Confirm dinner reservations',
      '2. Pack an umbrella'
    ].join('\n');

    const blocks = parseMarkdownBlocks(reply);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list'
    ]);

    const ul = blocks[2];
    expect(ul.type).toBe('list');
    if (ul.type === 'list') {
      expect(ul.ordered).toBe(false);
      expect(ul.items).toHaveLength(2);
      expect(ul.items[0].sublists).toHaveLength(1);
      expect(ul.items[0].sublists?.[0].items).toHaveLength(2);
    }

    const ol = blocks[3];
    expect(ol.type).toBe('list');
    if (ol.type === 'list') {
      expect(ol.ordered).toBe(true);
      expect(ol.items).toHaveLength(2);
    }
  });

  it('parses fenced code blocks, blockquotes, horizontal rules, and GFM tables', () => {
    const md = [
      '> **Tip:** Carry cash for night markets.',
      '',
      '---',
      '',
      '| Flight | Route | Time |',
      '| :--- | :---: | ---: |',
      '| **TG603** | HKG → BKK | 7:55 AM |',
      '',
      '```text',
      'Confirmation: ABC123',
      '```'
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(['blockquote', 'hr', 'table', 'code']);

    const table = blocks[2];
    if (table.type === 'table') {
      expect(table.alignments).toEqual(['left', 'center', 'right']);
      expect(table.headers).toHaveLength(3);
      expect(table.rows).toHaveLength(1);
    }
  });
});

describe('AssistantMarkdown rendering & plain-text conversion', () => {
  it('renders formatted HTML without raw markdown asterisks', () => {
    const md = [
      'Here are your **Hong Kong** highlights:',
      '',
      '* **Bar Leone** — *Cocktail bar* in Central',
      '* **Dim Sum** at [Tim Ho Wan](https://example.com/thw)'
    ].join('\n');

    const html = renderToStaticMarkup(createElement(AssistantMarkdown, { text: md }));

    expect(html).toContain('<strong class="font-semibold">Hong Kong</strong>');
    expect(html).toContain('<ul');
    expect(html).toContain('<strong class="font-semibold">Bar Leone</strong>');
    expect(html).toContain('<em class="italic">Cocktail bar</em>');
    expect(html).toContain('href="https://example.com/thw"');
    expect(html).not.toContain('**');
    expect(html).not.toContain('* ');
  });

  it('converts markdown cleanly to plain text for read-aloud TTS', () => {
    const md = [
      '### Next Flight',
      '* **TG603** departs at *7:55 AM* — [View airline](https://thaiairways.com)'
    ].join('\n');

    expect(markdownToPlainText(md)).toBe(
      'Next Flight. TG603 departs at 7:55 AM — View airline'
    );
  });
});
