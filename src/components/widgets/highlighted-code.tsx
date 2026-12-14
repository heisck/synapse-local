"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { bundledLanguages, bundledLanguagesAlias, createHighlighter, createJavaScriptRegexEngine, type BundledLanguage, type Highlighter } from "shiki";

/** A language Shiki knows, or plain text. */
export const codeLanguage = (language?: string) => {
  const lang = (language ?? "").trim().toLowerCase();
  return Object.hasOwn(bundledLanguages, lang) || Object.hasOwn(bundledLanguagesAlias, lang) ? lang : "text";
};

const THEMES = { light: "github-light", dark: "github-dark" } as const;
let highlighter: Promise<Highlighter> | null = null;

/** One highlighter for the page (JavaScript regex engine: no WebAssembly), loading each language once. */
async function highlight(code: string, lang: string): Promise<string> {
  highlighter ??= createHighlighter({ themes: Object.values(THEMES), langs: [], engine: createJavaScriptRegexEngine() });
  const shiki = await highlighter;
  if (lang !== "text" && !shiki.getLoadedLanguages().includes(lang)) await shiki.loadLanguage(lang as BundledLanguage);
  return shiki.codeToHtml(code, { lang, themes: THEMES, defaultColor: false });
}

/**
 * Code with syntax colours (Shiki, light and dark themes through CSS variables) and a copy button. Shows plain text
 * until the colours are ready, so live code (a slider changing a value) never blanks.
 */
export function HighlightedCode({ code, language, title }: { code: string; language?: string; title?: string }) {
  const lang = codeLanguage(language);
  const [coloured, setColoured] = useState<{ code: string; lang: string; html: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    highlight(code, lang)
      .then((html) => { if (live) setColoured({ code, lang, html }); })
      .catch((error: unknown) => console.warn("[Code] highlighting failed, showing plain text", { lang, error }));
    return () => { live = false; };
  }, [code, lang]);
  const ready = coloured && coloured.lang === lang ? coloured : null;
  const label = title || (lang === "text" ? "" : lang.toUpperCase());

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-muted/60 text-left" data-code-block={lang}>
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 text-xs text-muted-foreground">
        <span className="font-medium">{label}</span>
        <button
          type="button"
          aria-label="Copy code"
          onClick={() => void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}
          className="rounded p-1 hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
      {ready && ready.code === code
        ? <div className="shiki-box overflow-auto p-3 text-[0.8rem] leading-relaxed" dangerouslySetInnerHTML={{ __html: ready.html }} />
        : <pre className="overflow-auto p-3 text-[0.8rem] leading-relaxed"><code>{code}</code></pre>}
    </div>
  );
}
