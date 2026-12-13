import { HighlightedCode } from "@/components/widgets/highlighted-code";
import katex from "katex";
import { memo, type ReactNode } from "react";

// Same blocks as the speech splitter's SCREEN_BLOCK, plus a fence still open at the end while streaming.
const BLOCK = /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?:^[ \t]*\|.*\|[ \t]*(?:\n|$))+/gm;

function mathHtml(formula: string, displayMode: boolean): string {
  return katex.renderToString(formula, { displayMode, throwOnError: false, trust: false, maxSize: 20 });
}

// Memoised: boxes stay on screen while the reply streams word by word, and KaTeX is the expensive part.
export const EquationBlock = memo(function EquationBlock({ formula }: { formula: string }) {
  return <div className="overflow-auto" dangerouslySetInnerHTML={{ __html: mathHtml(formula, true) }} />;
});

export const CodeBlock = memo(function CodeBlock({ code, language }: { code: string; language?: string }) {
  return <HighlightedCode code={code} language={language} />;
});

function renderBlock(block: string, key: number): ReactNode {
  const raw = block.trim();
  if (raw.startsWith("|")) {
    const rows = raw.split("\n").map((line) => line.trim().slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll("\\|", "|")));
    const header = rows.length > 1 && rows[1].every(cell => /^:?-{3,}:?$/.test(cell));
    return <div key={key} className="overflow-auto"><table className="border-collapse text-sm">
      {header && <thead><tr>{rows[0].map((cell, i) => <th scope="col" className="border border-border p-2" key={i}><InlineText text={cell} /></th>)}</tr></thead>}
      <tbody>{rows.slice(header ? 2 : 0).map((row, r) => <tr key={r}>{row.map((cell, i) =>
        <td className="border border-border p-2" key={i}><InlineText text={cell} /></td>)}</tr>)}</tbody>
    </table></div>;
  }
  if (raw.startsWith("$$") || raw.startsWith("\\[")) return <EquationBlock key={key} formula={raw.slice(2, -2)} />;
  const language = /^(?:```|~~~)([\w+#-]*)/.exec(raw)?.[1];
  return <CodeBlock key={key} language={language} code={raw.replace(/^(?:```|~~~)(?:[^\n`~]*\n)?/, "").replace(/\n?(?:```|~~~)$/, "")} />;
}

const LINK = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/;

/** One line of prose: `$x$` or `\(x\)` as inline maths, `**bold**` as bold, `[text](https://...)` as a link, the rest plain. */
export function InlineText({ text }: { text: string }) {
  // Inline `code` first, so a $ or ** inside it stays literal.
  const parts = text.split(/(`[^`\n]+`|\\\([\s\S]+?\\\)|(?<![\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g);
  return <>{parts.map((part, index) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{part.slice(1, -1)}</code>;
    const link = LINK.exec(part);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{link[1]}</a>;
    if (part.startsWith("\\(")) return <span key={index} dangerouslySetInnerHTML={{ __html: mathHtml(part.slice(2, -2), false) }} />;
    if (part.length > 2 && part.startsWith("$") && part.endsWith("$")) return <span key={index} dangerouslySetInnerHTML={{ __html: mathHtml(part.slice(1, -1), false) }} />;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={index}><InlineText text={part.slice(2, -2)} /></strong>;
    return part;
  })}</>;
}

/** Only the screen blocks of a reply (maths, tables, code): the prose is spoken, not shown. */
export const TeachingBlocks = memo(function TeachingBlocks({ text }: { text: string }) {
  const blocks = text.match(BLOCK) ?? [];
  return <div className="min-w-0 space-y-3 text-left">{blocks.map((block, index) => renderBlock(block, index))}</div>;
});

/** A whole text box: prose paragraphs (with inline maths) between the same blocks. */
export const RichText = memo(function RichText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let last = 0;
  const prose = (chunk: string) => chunk.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean).forEach((paragraph) => {
    nodes.push(<p key={nodes.length} className="whitespace-pre-wrap leading-relaxed"><InlineText text={paragraph} /></p>);
  });
  for (const match of text.matchAll(BLOCK)) {
    prose(text.slice(last, match.index));
    nodes.push(renderBlock(match[0], nodes.length));
    last = match.index + match[0].length;
  }
  prose(text.slice(last));
  return <div className="min-w-0 space-y-3 text-left text-sm">{nodes}</div>;
});
