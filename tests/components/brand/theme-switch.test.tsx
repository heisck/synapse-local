// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeSwitch } from "@/components/brand/theme-switch";

describe("ThemeSwitch", () => {
  afterEach(() => window.localStorage.clear());

  it("rounds the vertical pill's outer end to follow the track's curve on the top and bottom slots", () => {
    render(<ThemeSwitch vertical />);
    const pill = screen.getByTestId("theme-pill");
    act(() => fireEvent.click(screen.getByRole("radio", { name: "Light theme" })));
    expect(pill.style.borderRadius).toBe("17px 17px 13px 13px / 17px 17px 9px 9px");
    act(() => fireEvent.click(screen.getByRole("radio", { name: "Dark theme" })));
    expect(pill.style.borderRadius).toBe("13px");
    act(() => fireEvent.click(screen.getByRole("radio", { name: "Match the system theme" })));
    expect(pill.style.borderRadius).toBe("13px 13px 17px 17px / 9px 9px 17px 17px");
  });

  it("keeps the plain round pill when horizontal", () => {
    render(<ThemeSwitch />);
    act(() => fireEvent.click(screen.getByRole("radio", { name: "Light theme" })));
    expect(screen.getByTestId("theme-pill").style.borderRadius).toBe("");
  });
});
