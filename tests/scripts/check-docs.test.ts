import { describe, expect, it } from "vitest";
import { codeNameMentions, findDocProblems, headingAnchors, looksLikeCodeName } from "../../scripts/check-docs.mjs";

const repo = (files: Record<string, string>, codeNames: string[] = []) => ({
  codeNames: new Set(codeNames),
  fileExists: (path: string) => path in files || Object.keys(files).some((file) => file.startsWith(`${path}/`)),
  readFile: (path: string) => files[path] ?? "",
});

describe("check-docs", () => {
  it("reports a backticked repo path and a relative link to files that are gone, with their lines", () => {
    const docs = { "docs/BUILD.md": "# Build\n\nSee `src/lib/gone.ts:12` and [plan](phases/PLAN.md).\n" };
    expect(findDocProblems(docs, repo(docs))).toEqual([
      { path: "docs/BUILD.md", line: 3, problem: "links to phases/PLAN.md, which does not exist" },
      { path: "docs/BUILD.md", line: 3, problem: "links to src/lib/gone.ts:12, which does not exist" },
    ]);
  });

  it("accepts files and folders that exist, URLs, patterns and paths inside fenced code", () => {
    const docs = { "AGENTS.md": "`src/lib/a.ts`, `src/lib/`, [x](https://example.com), `src/**/*.ts`, `src/x/…`\n```\nsrc/nothing.ts `src/nothing.ts`\n```\n" };
    expect(findDocProblems(docs, repo({ ...docs, "src/lib/a.ts": "" }))).toEqual([]);
  });

  it("reports a link to a heading that does not exist, using GitHub's anchor rules", () => {
    const files = { "docs/A.md": "[ok](B.md#use-the---advisor-flag) [bad](B.md#use-the-advisor-flag)", "docs/B.md": "### Use the `--advisor` flag\n" };
    expect(headingAnchors(files["docs/B.md"])).toEqual(new Set(["use-the---advisor-flag"]));
    expect(findDocProblems({ "docs/A.md": files["docs/A.md"] }, repo(files)).map((problem) => problem.problem))
      .toEqual(["links to B.md#use-the-advisor-flag, but that heading does not exist"]);
  });

  it("reports a code name no code file holds, unless the doc marks it not-code", () => {
    const docs = { "docs/PLAN.md": "Use `buildWidgetDocument()` and `oldHelperName`, not `fooBar`. <!-- not-code: fooBar; a library field -->\n" };
    expect(findDocProblems(docs, repo(docs, ["buildWidgetDocument"]))).toEqual([
      { path: "docs/PLAN.md", line: 1, problem: "names `oldHelperName`, which no code file holds" },
    ]);
  });

  it("skips dated PROGRESS logs and outside-API guides", () => {
    const docs = { "docs/phases/p/PROGRESS.md": "`src/gone.ts` `oldHelperName`", "docs/build-guide/Advisor.md": "`advisorModel`" };
    expect(findDocProblems(docs, repo(docs))).toEqual([]);
  });

  it("skips finished phases in docs/history but still checks a live doc's link into them", () => {
    const docs = {
      "docs/history/phases/p/PLAN.md": "[gone](../../BUILD.md) `src/gone.ts` `oldHelperName`",
      "docs/BUILD.md": "[old plan](history/phases/q/PLAN.md)",
    };
    expect(findDocProblems(docs, repo(docs))).toEqual([
      { path: "docs/BUILD.md", line: 1, problem: "links to history/phases/q/PLAN.md, which does not exist" },
    ]);
  });

  it("only treats camelCase, two-hump PascalCase and SCREAMING_SNAKE spans of five or more letters as code names", () => {
    expect(["fooBar", "CanvasBoard", "WIDGET_CSP"].every(looksLikeCodeName)).toBe(true);
    expect(["Phase", "html", "aB", "kebab-case", "README"].some(looksLikeCodeName)).toBe(false);
    expect(codeNameMentions("`ball.topEdge` `<CanvasBoard>` `npm run lint`").map((mention) => mention.name)).toEqual(["topEdge", "CanvasBoard"]);
  });
});
