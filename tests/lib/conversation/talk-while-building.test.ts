import { describe, expect, it } from "vitest";
import {
  briefKeepsBuild,
  describeAsideForTalker,
  describeAsidesForBuilder,
} from "@/lib/conversation/talk-while-building";

describe("briefKeepsBuild", () => {
  it("keeps the build when the talker sent no brief or an empty one", () => {
    expect(briefKeepsBuild(null)).toBe(true);
    expect(briefKeepsBuild("   ")).toBe(true);
  });

  it("keeps the build for 'nothing to build', with or without a medium label", () => {
    expect(briefKeepsBuild("nothing to build")).toBe(true);
    expect(briefKeepsBuild("Nothing to build.")).toBe(true);
    expect(briefKeepsBuild("medium: nothing to build")).toBe(true);
  });

  it("stops the build when the brief names a change after 'nothing to build'", () => {
    expect(briefKeepsBuild("nothing to build. Enlarge the text in the tree box")).toBe(false);
  });

  it("stops the build for a new medium, a stop or the end of the session", () => {
    expect(briefKeepsBuild("medium: diagram. Show the parse tree for 2 + 7")).toBe(false);
    expect(briefKeepsBuild("stop the lesson and wait")).toBe(false);
    expect(briefKeepsBuild("end the session")).toBe(false);
  });
});

describe("describeAsideForTalker", () => {
  it("passes the learner's words first and explains both brief outcomes", () => {
    const prompt = describeAsideForTalker("how long will this take?");
    expect(prompt.startsWith("how long will this take?\n")).toBe(true);
    expect(prompt).toContain("<brief>nothing to build</brief>");
    expect(prompt).toContain("<brief>end the session</brief>");
  });
});

describe("describeAsidesForBuilder", () => {
  it("says nothing when the learner was quiet during the build", () => {
    expect(describeAsidesForBuilder([])).toBe("");
  });

  it("lists each aside in order with what the voice answered", () => {
    const note = describeAsidesForBuilder([
      { words: "is this the front end?", said: "Yes, that's the front end. " },
      { words: "cool", said: "Glad it helps." },
    ]);
    expect(note).toBe(
      '\n\n[While you were building, the learner said "is this the front end?" and the voice answered "Yes, that\'s the front end."]' +
        '\n[While you were building, the learner said "cool" and the voice answered "Glad it helps."]',
    );
  });
});
