// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { codeLanguage, HighlightedCode } from "@/components/widgets/highlighted-code";

describe("HighlightedCode", () => {
  it("knows common languages and falls back to plain text", () => {
    expect(codeLanguage("CSS")).toBe("css");
    expect(codeLanguage("py")).toBe("py");
    expect(codeLanguage("klingon")).toBe("text");
    expect(codeLanguage(undefined)).toBe("text");
  });

  it("treats built-in object names as unknown languages, not as languages to load", () => {
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"]) expect(codeLanguage(name)).toBe("text");
  });

  it("shows the code at once, then with colours, labelled with its language", async () => {
    const { container } = render(<HighlightedCode code={"td { padding: 15px; }"} language="css" />);
    expect(container.textContent).toContain("td { padding: 15px; }");
    expect(screen.getByText("CSS")).toBeTruthy();
    await waitFor(() => expect(container.querySelector(".shiki-box .shiki")).not.toBeNull(), { timeout: 5000 });
    expect(container.querySelector(".shiki-box")!.textContent).toContain("padding");
  });
});
