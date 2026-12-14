// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeSwitch } from "@/components/brand/theme-switch";

describe("ThemeSwitch", () => {
  afterEach(() => window.localStorage.clear());

  it("checks the theme the learner picks, and moves the pill to its slot in either direction", () => {
    for (const [vertical, axis] of [[true, "translateY"], [false, "translateX"]] as const) {
      const { unmount } = render(<ThemeSwitch vertical={vertical} />);
      act(() => fireEvent.click(screen.getByRole("radio", { name: "Dark theme" })));
      expect(screen.getByRole("radio", { name: "Dark theme" }).getAttribute("aria-checked")).toBe("true");
      expect(screen.getByRole("radio", { name: "Light theme" }).getAttribute("aria-checked")).toBe("false");
      expect(screen.getByTestId("theme-pill").style.transform).toBe(`${axis}(100%)`);
      unmount();
    }
  });
});
