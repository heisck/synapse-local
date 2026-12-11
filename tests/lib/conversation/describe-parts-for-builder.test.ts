import { describe, expect, it } from "vitest";
import { describePartsForBuilder } from "@/lib/conversation/describe-parts-for-builder";

const part = (id: string, shows = `the ${id} stage`) => ({ id, title: id.toUpperCase(), shows });

describe("describePartsForBuilder", () => {
  it("tells the builder what the learner said, what the voice says, and the parts in order with their ids", () => {
    const text = describePartsForBuilder([part("lexer"), part("parser")], "  Teach the compiler ", "Two stages today.");
    const lines = text.split("\n");
    expect(lines[0]).toBe('[The learner said: "Teach the compiler"]');
    expect(lines[1]).toBe('[Synapse\'s voice is saying aloud: "Two stages today."]');
    expect(lines.slice(-2)).toEqual(["1. lexer (LEXER): the lexer stage", "2. parser (PARSER): the parser stage"]);
    expect(text).toContain("each as one box whose id is the part's id");
  });

  it("leaves out the voice line when the voice has said nothing yet", () => {
    const text = describePartsForBuilder([part("lexer")], "Go on", "   ");
    expect(text).not.toContain("saying aloud");
    expect(text.split("\n")).toHaveLength(3);
  });

  it("keeps only the latest 800 characters of a long voice text, marked as cut", () => {
    const said = `${"a".repeat(900)}END`;
    const voiceLine = describePartsForBuilder([part("lexer")], "Go on", said).split("\n")[1];
    expect(voiceLine).toContain(`…${said.slice(-800)}"`);
    expect(voiceLine).not.toContain("a".repeat(801));
  });
});
