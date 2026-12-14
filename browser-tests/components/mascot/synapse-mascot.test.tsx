import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";

// The mascot's animations come from one static stylesheet, not a <style> per instance: check that the real browser
// applies it to each pose, the speaking mouth, and the head-only crop.
describe("SynapseMascot in Chromium", () => {
  it("animates each pose and the speaking mouth from the shared stylesheet", async () => {
    const { container, rerender } = await render(<SynapseMascot pose="idle" label="" />);
    const head = () => container.querySelector(".joint-head") as SVGGElement;
    expect(getComputedStyle(head()).animationName).toBe("animIdleHead");

    await rerender(<SynapseMascot pose="think" speaking label="" />);
    expect(getComputedStyle(head()).animationName).toBe("animThinkHead");
    const mouth = container.querySelector(".mascot-speaking-mouth") as SVGGElement;
    expect(getComputedStyle(mouth).animationName).toBe("mascotTalk");
  });

  it("hides the body and shadow in the head-only crop", async () => {
    const { container } = await render(<SynapseMascot pose="idle" headOnly label="" />);
    const shadow = container.querySelector(".joint-shadow") as SVGGElement;
    const arm = container.querySelector(".joint-arm-l") as SVGGElement;
    expect(getComputedStyle(shadow).display).toBe("none");
    expect(getComputedStyle(arm).display).toBe("none");
    expect(getComputedStyle(container.querySelector(".joint-head") as SVGGElement).display).not.toBe("none");
  });
});
