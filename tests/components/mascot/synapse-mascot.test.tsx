// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";

describe("SynapseMascot", () => {
  it("renders thinking pose, speaking mouth, and headOnly avatar mode", () => {
    const { container, rerender } = render(
      <SynapseMascot pose="think" speaking={false} size={300} label="Synapse thinking" />,
    );
    const svg = screen.getByRole("img", { name: "Synapse thinking" });
    expect(svg.getAttribute("data-pose")).toBe("think");
    expect(svg.getAttribute("viewBox")).toBe("-45 -120 690 740");
    expect(container.querySelector(".mascot-speaking-mouth")).toBeNull();

    rerender(<SynapseMascot pose="idle" speaking headOnly size={56} label="Synapse speaking" />);
    expect(svg.getAttribute("data-pose")).toBe("idle");
    expect(svg.getAttribute("data-head-only")).toBe("true");
    expect(svg.getAttribute("data-speaking")).toBe("true");
    expect(svg.getAttribute("viewBox")).toBe("95 -25 410 350");
    expect(container.querySelector(".mascot-speaking-mouth")).not.toBeNull();
  });

  it("shares one static stylesheet instead of putting a style block in every mascot", () => {
    const { container } = render(
      <>
        <SynapseMascot pose="idle" label="" />
        <SynapseMascot pose="think" headOnly label="" />
      </>,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(2);
    expect(container.querySelector("style")).toBeNull();
  });

  it("raises the idea bulb and an eyebrow only while thinking", () => {
    const { container, rerender } = render(<SynapseMascot pose="idle" label="" />);
    expect(container.querySelector(".animate-pulse")).toBeNull();
    rerender(<SynapseMascot pose="think" label="" />);
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
  });

  it("holds still only while paused under an opaque screen", () => {
    const { rerender } = render(<SynapseMascot pose="idle" label="Synapse" paused />);
    expect(screen.getByRole("img", { name: "Synapse" }).getAttribute("data-paused")).toBe("true");
    rerender(<SynapseMascot pose="idle" label="Synapse" />);
    expect(screen.getByRole("img", { name: "Synapse" }).hasAttribute("data-paused")).toBe(false);
  });
});
