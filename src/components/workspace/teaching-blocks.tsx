import katex from "katex";
import { memo } from "react";

export const TeachingBlocks = memo(function TeachingBlocks({ text }: { text: string }) {
  // Same blocks as the speech splitter's SCREEN_BLOCK, plus a fence still open at the end while streaming.
  const blocks = text.match(/```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?:^[ \t]*\|.*\|[ \t]*(?:\n|$))+/gm) ?? [];
  return <div className="min-w-0 space-y-3 text-left">{blocks.map((block, index) => {
    const raw = block.trim();
    if (raw.startsWith("|")) {
      const rows = raw.split("\n").map((line) => line.trim().slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll("\\|", "|")));
      const header = rows.length > 1 && rows[1].every(cell => /^:?-{3,}:?$/.test(cell));
      return <div key={index} className="overflow-auto"><table className="border-collapse text-sm">
        {header && <thead><tr>{rows[0].map((cell, i) => <th scope="col" className="border p-2" key={i}>{cell}</th>)}</tr></thead>}
        <tbody>{rows.slice(header ? 2 : 0).map((row, r) => <tr key={r}>{row.map((cell, i) =>
          <td className="border p-2" key={i}>{cell}</td>)}</tr>)}</tbody>
      </table></div>;
    }
    if (raw.startsWith("$$") || raw.startsWith("\\[")) {
      const formula = raw.slice(2, -2);
      const html = katex.renderToString(formula, { displayMode: true, throwOnError: false, trust: false, maxSize: 20 });
      return <div className="overflow-auto" key={index} dangerouslySetInnerHTML={{ __html: html }} />;
    }
    return <pre className="overflow-auto rounded-lg bg-muted p-3 text-xs" key={index}><code>{
      raw.replace(/^(?:```|~~~)(?:[^\n`~]*\n)?/, "").replace(/\n?(?:```|~~~)$/, "")
    }</code></pre>;
  })}</div>;
});
