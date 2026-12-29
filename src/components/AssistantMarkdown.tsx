import { Fragment, useMemo, type ReactNode } from 'react';
import {
  parseMarkdownBlocks,
  type InlineNode,
  type MarkdownBlock,
  type MarkdownListBlock,
  type TableAlignment
} from '../lib/assistantMarkdown';

interface AssistantMarkdownProps {
  text: string;
}

function renderInlineNodes(nodes: InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.text}</Fragment>;
      case 'br':
        return <br key={key} />;
      case 'strong':
        return (
          <strong key={key} className="font-semibold">
            {renderInlineNodes(node.children, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInlineNodes(node.children, key)}
          </em>
        );
      case 'del':
        return (
          <del key={key} className="line-through opacity-75">
            {renderInlineNodes(node.children, key)}
          </del>
        );
      case 'code':
        return (
          <code
            key={key}
            className="px-1 py-0.5 rounded bg-slate-100 border border-slate-200/70 font-mono text-[11px] break-words"
          >
            {node.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-teal-700 underline decoration-teal-700/40 underline-offset-2 hover:text-teal-800 break-words"
          >
            {renderInlineNodes(node.children, key)}
          </a>
        );
    }
  });
}

function renderListBlock(list: MarkdownListBlock, keyPrefix: string, depth: number): ReactNode {
  const isNested = depth > 0;
  const listClass = list.ordered
    ? `list-decimal pl-4 ${isNested ? 'mt-1 space-y-0.5' : 'space-y-1'} marker:text-slate-500 marker:font-medium`
    : `${isNested ? 'list-[circle] mt-1 space-y-0.5' : 'list-disc space-y-1'} pl-4 marker:text-slate-400`;

  const items = list.items.map((item, idx) => {
    const itemKey = `${keyPrefix}-li-${idx}`;
    return (
      <li key={itemKey} className="pl-0.5 leading-relaxed">
        <span>{renderInlineNodes(item.children, itemKey)}</span>
        {item.sublists &&
          item.sublists.map((sub, subIdx) =>
            renderListBlock(sub, `${itemKey}-sub-${subIdx}`, depth + 1)
          )}
      </li>
    );
  });

  if (list.ordered) {
    return (
      <ol key={keyPrefix} start={list.start} className={listClass}>
        {items}
      </ol>
    );
  }
  return (
    <ul key={keyPrefix} className={listClass}>
      {items}
    </ul>
  );
}

function tableAlignClass(alignment: TableAlignment): string {
  switch (alignment) {
    case 'center':
      return 'text-center';
    case 'right':
      return 'text-right';
    default:
      return 'text-left';
  }
}

function renderBlocks(blocks: MarkdownBlock[], keyPrefix: string): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-b-${idx}`;
    switch (block.type) {
      case 'heading': {
        const headingClass =
          block.level === 1
            ? 'text-[13px] font-bold leading-snug'
            : block.level === 2
              ? 'text-xs font-bold leading-snug'
              : 'text-xs font-semibold leading-snug';
        return (
          <div key={key} role="heading" aria-level={Math.min(6, block.level + 2)} className={headingClass}>
            {renderInlineNodes(block.children, key)}
          </div>
        );
      }
      case 'paragraph':
        return (
          <p key={key} className="leading-relaxed">
            {renderInlineNodes(block.children, key)}
          </p>
        );
      case 'list':
        return renderListBlock(block, key, 0);
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="border-l-2 border-teal-500/60 pl-2.5 py-0.5 text-slate-600 space-y-1.5"
          >
            {renderBlocks(block.blocks, key)}
          </blockquote>
        );
      case 'code':
        return (
          <pre
            key={key}
            className="overflow-x-auto rounded-xl bg-slate-100 border border-slate-200 px-2.5 py-2 text-[11px] font-mono leading-snug whitespace-pre"
          >
            <code>{block.code}</code>
          </pre>
        );
      case 'hr':
        return <hr key={key} className="border-0 border-t border-slate-200 my-1.5" />;
      case 'table':
        return (
          <div key={key} className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  {block.headers.map((cell, cIdx) => (
                    <th
                      key={`${key}-h-${cIdx}`}
                      className={`px-2 py-1.5 font-semibold whitespace-nowrap ${tableAlignClass(
                        block.alignments[cIdx] ?? null
                      )}`}
                    >
                      {renderInlineNodes(cell, `${key}-h-${cIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr
                    key={`${key}-r-${rIdx}`}
                    className="border-b border-slate-100 last:border-b-0"
                  >
                    {row.map((cell, cIdx) => (
                      <td
                        key={`${key}-r-${rIdx}-c-${cIdx}`}
                        className={`px-2 py-1.5 align-top ${tableAlignClass(
                          block.alignments[cIdx] ?? null
                        )}`}
                      >
                        {renderInlineNodes(cell, `${key}-r-${rIdx}-c-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export function AssistantMarkdown({ text }: AssistantMarkdownProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  if (blocks.length === 0) {
    return null;
  }

  return <div className="space-y-2 break-words">{renderBlocks(blocks, 'md')}</div>;
}
