"use client";

import katex from "katex";
import { memo, type ReactNode } from "react";
import { CodeBlock, EquationBlock } from "@/components/workspace/teaching-blocks";
import { formatPlanText } from "@/lib/plan/format-plan-text";
import { cn } from "@/lib/utils";

const BLOCK =
  /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?:^[ \t]*\|.*\|[ \t]*(?:\n|$))+/gm;
const LINK = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/;
const INLINE_TOKEN =
  /(`[^`\n]+`|\\\([\s\S]+?\\\)|(?<![\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)|\*\*[^*\n]+\*\*|(?<!\*)\*[^*\n]+\*(?!\*)|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;

function mathHtml(formula: string, displayMode: boolean): string {
  return katex.renderToString(formula, { displayMode, throwOnError: false, trust: false, maxSize: 20 });
}

/**
 * Inline rich text for Plan Mode: cleans decorative dashes, renders KaTeX (`$x$`, `\(x\)`),
 * `**bold**`, `*italic*`, `` `code` ``, and safe https links.
 */
export const PlanInlineText = memo(function PlanInlineText({ text }: { text: string }) {
  const cleaned = formatPlanText(text);
  const parts = cleaned.split(INLINE_TOKEN);
  return (
    <>
      {parts.map((part, index) => {
        if (!part) return null;
        if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
          return (
            <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
              {part.slice(1, -1)}
            </code>
          );
        }
        const link = LINK.exec(part);
        if (link) {
          return (
            <a
              key={index}
              href={link[2]}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2"
            >
              {link[1]}
            </a>
          );
        }
        if (part.startsWith("\\(") && part.endsWith("\\)")) {
          return <span key={index} dangerouslySetInnerHTML={{ __html: mathHtml(part.slice(2, -2), false) }} />;
        }
        if (part.length > 2 && part.startsWith("$") && part.endsWith("$")) {
          return <span key={index} dangerouslySetInnerHTML={{ __html: mathHtml(part.slice(1, -1), false) }} />;
        }
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return (
            <strong key={index} className="font-semibold text-foreground">
              <PlanInlineText text={part.slice(2, -2)} />
            </strong>
          );
        }
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
          return (
            <em key={index}>
              <PlanInlineText text={part.slice(1, -1)} />
            </em>
          );
        }
        return part;
      })}
    </>
  );
});

function renderBlock(block: string, key: number): ReactNode {
  const raw = block.trim();
  if (raw.startsWith("|")) {
    const rows = raw
      .split("\n")
      .map((line) =>
        line
          .trim()
          .slice(1, -1)
          .split(/(?<!\\)\|/)
          .map((cell) => cell.trim().replaceAll("\\|", "|")),
      );
    const header = rows.length > 1 && rows[1].every((cell) => /^:?-{3,}:?$/.test(cell));
    return (
      <div key={key} className="overflow-auto">
        <table className="border-collapse text-sm">
          {header && (
            <thead>
              <tr>
                {rows[0].map((cell, i) => (
                  <th scope="col" className="border border-border p-2" key={i}>
                    <PlanInlineText text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.slice(header ? 2 : 0).map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td className="border border-border p-2" key={i}>
                    <PlanInlineText text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (raw.startsWith("$$") || raw.startsWith("\\[")) {
    return <EquationBlock key={key} formula={raw.slice(2, -2)} />;
  }
  const language = /^(?:```|~~~)([\w+#-]*)/.exec(raw)?.[1];
  return (
    <CodeBlock
      key={key}
      language={language}
      code={raw.replace(/^(?:```|~~~)(?:[^\n`~]*\n)?/, "").replace(/\n?(?:```|~~~)$/, "")}
    />
  );
}

/**
 * Multi-paragraph rich text for Plan Mode explanations, reading cards, and feedback:
 * runs `formatPlanText` first and renders KaTeX equations, bold/italic, tables, and code blocks.
 */
export const PlanRichText = memo(function PlanRichText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const cleaned = formatPlanText(text);
  const nodes: ReactNode[] = [];
  let last = 0;
  const pushProse = (chunk: string) => {
    chunk
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .forEach((paragraph) => {
        nodes.push(
          <p key={nodes.length} className="whitespace-pre-wrap leading-relaxed">
            <PlanInlineText text={paragraph} />
          </p>,
        );
      });
  };
  for (const match of cleaned.matchAll(BLOCK)) {
    const idx = match.index ?? 0;
    pushProse(cleaned.slice(last, idx));
    nodes.push(renderBlock(match[0], nodes.length));
    last = idx + match[0].length;
  }
  pushProse(cleaned.slice(last));
  return <div className={cn("min-w-0 space-y-2.5 text-left text-sm", className)}>{nodes}</div>;
});
