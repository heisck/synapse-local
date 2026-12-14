import { describe, expect, it, vi } from "vitest";
import {
  MAX_SPEECH_CHUNK_CHARS,
  SpeechFeed,
  lastSentenceEnd,
  lessonBreathSeconds,
  lessonSpeechUnits,
  splitForScreen,
  splitReplyIntoSpeechChunks,
  splitSpeechUnits,
  toSpeakableText,
} from "@/lib/speech/split-reply-into-speech-chunks";

describe("lesson pacing", () => {
  it("marks whole sentences without breaking a decimal or a title", () => {
    expect(lessonSpeechUnits("Dr. Green paid 2.50. Who goes next? Ama does.")).toEqual([
      "Dr. Green paid 2.50.", "Who goes next?", "Ama does.",
    ]);
    expect(lessonSpeechUnits("")).toEqual([]);
    expect(lessonSpeechUnits("Go. ".repeat(200)).length).toBeLessThanOrEqual(64);
  });

  it("leaves more thinking time after a question and preserves the original pace on request", () => {
    expect(lessonBreathSeconds("Next?", "gentle")).toBeGreaterThan(1);
    expect(lessonBreathSeconds("Next?", "slow")).toBeGreaterThan(lessonBreathSeconds("Next?", "gentle"));
    expect(lessonBreathSeconds("First.", "gentle")).toBeGreaterThan(0);
    expect(lessonBreathSeconds("First,", "gentle")).toBe(0);
    expect(lessonBreathSeconds("Next?", "original")).toBe(0);
  });
});

describe("lastSentenceEnd", () => {
  it.each([
    ["No end yet", 0],
    ["One. Two", 5],
    ["One. Two.", 9],
    ['A question? "Quoted." Then', 22],
    ["A line\nthen more", 7],
    ["", 0],
    ["Text, e.g. books", 0],
    ["Done. Cats vs. dogs", 6],
    ["See Fig. 2 and more", 0],
    ["No. It is", 4],
    ["It is Mr. Bean's car. Then", 22],
    ["Apples, pears, etc. Then", 20],
  ])("%j ends its last whole sentence at %d", (text, end) => {
    expect(lastSentenceEnd(text)).toBe(end);
  });
});

describe("splitForScreen", () => {
  it("moves code blocks, display maths, and tables to shown and keeps prose in spoken", () => {
    const reply = [
      "Here is the loop.",
      "```python",
      "for i in range(3):",
      "    print(i)",
      "```",
      "And the formula: $$E = mc^2$$",
      "| Planet | Moons |",
      "| --- | --- |",
      "| Mars | 2 |",
      "Which has more?",
    ].join("\n");

    const { spoken, shown } = splitForScreen(reply);
    expect(spoken).toBe("Here is the loop.\nAnd the formula:\nWhich has more?");
    expect(shown).toContain("for i in range(3):");
    expect(shown).toContain("$$E = mc^2$$");
    expect(shown).toContain("| Mars | 2 |");
  });

  it("does not mistake a pipe inside prose for a table", () => {
    expect(splitForScreen("Use a | b for either one.")).toEqual({
      spoken: "Use a | b for either one.",
      shown: "",
    });
  });

  it("moves an unclosed trailing code block to shown instead of speaking it", () => {
    const { spoken, shown } = splitForScreen("Before.\n```ts\nconst secret = 1;");
    expect(spoken).toBe("Before.");
    expect(shown).toContain("const secret = 1;");
  });
});

describe("toSpeakableText", () => {
  it("strips markdown formatting, links, and raw URLs", () => {
    const clean = toSpeakableText(
      "### **Next Steps**\nCheck [the guide](https://example.com) and `npm test` at https://localhost:3000.\n\n---\n- First item\n- Second item"
    );
    expect(clean).toBe("Next Steps. Check the guide and npm test at link. First item. Second item.");
    expect(clean).not.toContain("#");
    expect(clean).not.toContain("*");
    expect(clean).not.toContain("`");
    expect(clean).not.toContain("https://");
  });

  it("reads indented star bullets and a number that starts a bullet as list items, never as times (review)", () => {
    const nested = toSpeakableText("* first\n  * nested item");
    expect(nested).not.toMatch(/times/);
    expect(nested).toContain("nested item");
    expect(toSpeakableText("Step 1\n* 2 apples")).not.toMatch(/times/);
    expect(toSpeakableText("3 * 4 is twelve.")).toBe("3 times 4 is twelve.");
  });

  it("says a lone star or a star between words as times, and still strips emphasis stars (haiku, r6 eval)", () => {
    expect(toSpeakableText("In our line, + and * are grouped by precedence.")).toBe("In our line, + and times are grouped by precedence.");
    expect(toSpeakableText("Then a*b is computed, and *this* is **bold**.")).toBe("Then a times b is computed, and this is bold.");
  });

  it("keeps snake_case underscores while stripping italic and bold underscores", () => {
    expect(toSpeakableText("Call _my_helper_ on `snake_case_var` or __fast_mode__.")).toBe(
      "Call my_helper on snake_case_var or fast_mode."
    );
  });

  it("reads inline maths as words while leaving prices alone", () => {
    expect(toSpeakableText("Use $x^2 + \\frac{1}{2}$ and \\(\\sqrt{y}\\).")).toBe(
      "Use x squared plus 1 over 2 and the square root of y."
    );
    expect(toSpeakableText("Tickets cost $5-$10 or US$5.")).toBe("Tickets cost $5-$10 or US$5.");
  });

  it("joins wrapped prose lines while keeping numbered steps separated", () => {
    expect(toSpeakableText("The cell is\nthe basic unit.")).toBe("The cell is the basic unit.");
    expect(toSpeakableText("Steps:\n1. Open the file\n2. Run tests")).toBe(
      "Steps. 1, Open the file. 2, Run tests."
    );
  });
});

describe("splitReplyIntoSpeechChunks", () => {
  it("returns an empty array for empty, whitespace, or code-only replies", () => {
    expect(splitReplyIntoSpeechChunks("")).toEqual([]);
    expect(splitReplyIntoSpeechChunks("   \n\t  ")).toEqual([]);
    expect(splitReplyIntoSpeechChunks("```js\nconsole.log(1)\n```")).toEqual([]);
    expect(splitReplyIntoSpeechChunks("$$a^2 + b^2 = c^2$$")).toEqual([]);
  });

  it("keeps short multi-sentence replies as one chunk and omits code blocks", () => {
    const reply = "First sentence. **Second** sentence!\n```bash\nrm -rf /\n```\nThird sentence?";
    expect(splitReplyIntoSpeechChunks(reply)).toEqual([
      "First sentence. Second sentence! Third sentence?",
    ]);
  });

  it("splits at sentence boundaries before exceeding the chunk limit", () => {
    const reply = "First sentence is here. Second sentence is here. Third sentence is here.";
    const chunks = splitReplyIntoSpeechChunks(reply, 50);
    expect(chunks).toEqual([
      "First sentence is here. Second sentence is here.",
      "Third sentence is here.",
    ]);
    expect(chunks.every((chunk) => chunk.length <= 50)).toBe(true);
  });

  it("cuts a very long unpunctuated sentence at spaces without dropping words", () => {
    const words = Array.from({ length: 250 }, (_, index) => `word${index}`).join(" ");
    const chunks = splitReplyIntoSpeechChunks(words);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= MAX_SPEECH_CHUNK_CHARS)).toBe(true);
    expect(chunks.join(" ")).toBe(`${words}.`);
  });

  it("hard-cuts a single token longer than the chunk limit", () => {
    const chunks = splitReplyIntoSpeechChunks("x".repeat(200), 80);
    expect(chunks.map((chunk) => chunk.length)).toEqual([80, 80, 41]);
  });

  it("rejects a non-positive maxChunkChars limit", () => {
    expect(() => splitReplyIntoSpeechChunks("Hello.", 0)).toThrow(RangeError);
    expect(() => splitReplyIntoSpeechChunks("Hello.", -5)).toThrow(RangeError);
  });
});

describe("SpeechFeed cues (phase 7 chunk 1)", () => {
  it("ends a chunk exactly at a cue, so a screen change called between two sentences fires after the first", () => {
    const feed = new SpeechFeed();
    feed.push("Scene two shows the parser. ");
    const cue = feed.caption.spoken.trimEnd().length;
    feed.cueAt(cue);
    feed.push("It reads the tokens one by one and builds a tree. Each node is a rule.");
    feed.finish();
    expect(feed.take()).toBe("Scene two shows the parser.");
    expect(feed.takenUpTo).toBe(cue);
    expect(feed.takeAll().join(" ")).toBe("It reads the tokens one by one and builds a tree. Each node is a rule.");
  });

  it("speaks the words before a cue at once, even when they end on no full stop", () => {
    const feed = new SpeechFeed();
    feed.push("a chart shows it best");
    expect(feed.take()).toBe(""); // waits for the sentence to end
    feed.cueAt(feed.caption.spoken.length);
    expect(feed.take()).toBe("a chart shows it best.");
    expect(feed.takenUpTo).toBe(feed.caption.spoken.length);
  });

  it("cuts mid-sentence at a cue and keeps the rest of the sentence for the next chunk", () => {
    const feed = new SpeechFeed();
    feed.push("Look at");
    feed.cueAt(7);
    feed.push(" this chart. It has two bars.");
    feed.finish();
    expect(feed.take()).toBe("Look at."); // speech cleanup ends every chunk on a stop
    expect(feed.takeAll().join(" ")).toBe("this chart. It has two bars.");
  });

  it("ignores a cue the voice has already passed and cues given twice", () => {
    const feed = new SpeechFeed();
    feed.push("One. Two. ");
    expect(feed.take()).toBe("One. Two.");
    feed.cueAt(3);
    feed.push("Three four five.");
    feed.cueAt(feed.caption.spoken.length);
    feed.cueAt(feed.caption.spoken.length);
    expect(feed.take()).toBe("Three four five.");
    expect(feed.take()).toBe("");
  });

  it("reports a cue reached by a cut with nothing to say, so the change is not held for the next sentence", () => {
    const feed = new SpeechFeed();
    const reached: number[] = [];
    feed.onSilentReach = (upTo) => reached.push(upTo);
    feed.push("It ends here. ");
    expect(feed.take()).toBe("It ends here.");
    feed.push("**");
    feed.cueAt(feed.caption.spoken.length);
    expect(feed.take()).toBe("");
    expect(reached).toEqual([feed.caption.spoken.length]);
  });

  it("splits a long stretch before a cue into bounded chunks whose last one reaches the cue", () => {
    const feed = new SpeechFeed(40);
    feed.push("This sentence is long enough to split. And this one also goes on a while.");
    const cue = feed.caption.spoken.length;
    feed.cueAt(cue);
    const chunks = feed.takeAll();
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 40)).toBe(true);
    expect(feed.takenUpTo).toBe(cue);
  });
});

describe("SpeechFeed", () => {
  it("skip drops what was written so far from speech and speaks only what comes after", () => {
    const feed = new SpeechFeed();
    feed.push("The front end reads your code.");
    expect(feed.take()).toBe("The front end reads your code.");
    feed.push(" The back end writes the machine code. Then");
    feed.skip();
    expect(feed.skips).toBe(1);
    expect(feed.take()).toBe("");
    expect(feed.takenUpTo).toBe(feed.caption.spoken.length);
    feed.push(" the linker joins the parts. It makes one program.");
    feed.finish();
    expect(feed.takeAll().join(" ")).toBe("It makes one program.");
    expect(feed.done).toBe(true);
  });

  it("skip part-way through a word drops the rest of that sentence, so the voice never starts mid-word", () => {
    const feed = new SpeechFeed();
    feed.push("Let me build the water cycle, so you can watch evaporation spe");
    feed.skip();
    feed.push("ed up as the temperature rises");
    expect(feed.take()).toBe("");
    feed.push(". The screen shows the lake. ");
    expect(feed.take()).toBe("The screen shows the lake.");
  });

  it("skip at a sentence end drops nothing that comes after", () => {
    const feed = new SpeechFeed();
    feed.push("Let me build the water cycle. ");
    feed.skip();
    feed.push("The screen shows the lake. ");
    expect(feed.take()).toBe("The screen shows the lake.");
  });

  it("a cut sentence that never ends is dropped when the reply finishes", () => {
    const feed = new SpeechFeed();
    feed.push("Let me build the water cy");
    feed.skip();
    feed.push("cle for you");
    feed.finish();
    expect(feed.take()).toBe("");
    expect(feed.done).toBe(true);
  });

  it("skip on an empty or finished feed leaves it done with nothing to say", () => {
    const feed = new SpeechFeed();
    feed.skip();
    feed.finish();
    expect(feed.take()).toBe("");
    expect(feed.done).toBe(true);
  });

  it("emits sentences as small deltas stream in, then flushes the tail on finish", () => {
    const feed = new SpeechFeed();
    for (const delta of ["Diff", "usion ", "is **move", "ment**. ", "It needs"]) {
      feed.push(delta);
    }
    expect(feed.take()).toBe("Diffusion is movement.");
    expect(feed.take()).toBe("");
    expect(feed.done).toBe(false);

    feed.push(" no energy. And it is passive");
    expect(feed.take()).toBe("It needs no energy.");
    expect(feed.take()).toBe("");

    feed.finish();
    expect(feed.take()).toBe("And it is passive.");
    expect(feed.done).toBe(true);
  });

  it("handles whole multi-sentence messages like Codex emits and bounds each chunk", () => {
    const feed = new SpeechFeed(60);
    feed.push("First whole sentence here. Second whole sentence here. Third whole sentence here.\n\n");
    expect(feed.takeAll()).toEqual([
      "First whole sentence here. Second whole sentence here.",
      "Third whole sentence here.",
    ]);
    feed.push("Fourth message arrives whole.\n\n");
    expect(feed.take()).toBe("Fourth message arrives whole.");
    feed.finish();
    expect(feed.done).toBe(true);
  });

  it("never speaks code blocks even while the closing fence has not streamed yet", () => {
    const feed = new SpeechFeed();
    feed.push("Here is the loop.\n");
    expect(feed.take()).toBe("Here is the loop.");

    // Mid-stream inside an unclosed code block that contains periods and newlines.
    feed.push("```python\nfor i in range(3):\n    print(i).\n");
    expect(feed.take()).toBe("");

    feed.push("```\nIt prints three numbers.");
    expect(feed.take()).toBe("It prints three numbers.");
    feed.finish();
    expect(feed.done).toBe(true);
    expect(feed.caption.shown).toContain("print(i).");
    expect(feed.caption.spoken).not.toContain("print(i)");
  });

  it("also omits tilde-fenced code blocks", () => {
    expect(splitReplyIntoSpeechChunks("Before.\n~~~\ncode.here()\n~~~\nAfter.")).toEqual([
      "Before. After.",
    ]);
  });

  it("never speaks incomplete markdown table rows mid-stream", () => {
    const feed = new SpeechFeed();
    feed.push("Look at the table.\n| Col A | Col B |\n| --- | --- |\n| 1.5");
    expect(feed.take()).toBe("Look at the table.");
    expect(feed.take()).toBe("");

    feed.push(" | ok |\nDone.");
    expect(feed.take()).toBe("Done.");
    feed.finish();
    expect(feed.caption.shown).toContain("| 1.5 | ok |");
  });

  it("splits a long unpunctuated stream at spaces once it passes maxChunkChars", () => {
    const feed = new SpeechFeed(40);
    feed.push("alpha bravo charlie delta echo foxtrot golf hotel");
    const first = feed.take();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThanOrEqual(40);
    expect(first).not.toMatch(/\s$/);

    feed.finish();
    const rest = feed.take();
    expect(`${first.replace(/\.$/, "")} ${rest.replace(/\.$/, "")}`).toBe(
      "alpha bravo charlie delta echo foxtrot golf hotel"
    );
    expect(feed.done).toBe(true);
  });

  it("stops speaking and warns if a later update rewrites already-taken text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const feed = new SpeechFeed();
      feed.update("First version. More");
      expect(feed.take()).toBe("First version.");
      feed.finish("Different version. More.");
      expect(feed.take()).toBe("");
      expect(feed.done).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("[SpeechFeed]"), expect.any(Object));
    } finally {
      warn.mockRestore();
    }
  });

  it("wakes waiters on new text and on abort", async () => {
    const feed = new SpeechFeed();
    const woken = feed.next();
    feed.push("One sentence.");
    await expect(woken).resolves.toBeUndefined();

    const controller = new AbortController();
    const aborted = feed.next(controller.signal);
    controller.abort();
    await expect(aborted).resolves.toBeUndefined();
  });

  it("is immediately done when finished with only code or empty text", () => {
    const feed = new SpeechFeed();
    feed.finish("```ts\nconst x = 1\n```");
    expect(feed.take()).toBe("");
    expect(feed.done).toBe(true);
  });

  it("keeps speaking when a split screen marker arrives right after consumed whitespace", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const feed = new SpeechFeed();
      feed.push("Here is the formula. ");
      expect(feed.take()).toBe("Here is the formula.");

      // First token of `$$` arrives alone, then closes in later tokens.
      feed.push("$");
      expect(feed.take()).toBe("");
      feed.push("$E = mc^2$$");
      expect(feed.take()).toBe("");
      feed.push(" And after.");
      expect(feed.take()).toBe("And after.");
      feed.finish();

      expect(feed.done).toBe(true);
      expect(feed.caption.shown).toBe("$$E = mc^2$$");
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("finishes cleanly when trailing whitespace was already consumed before an EOF screen block", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const feed = new SpeechFeed();
      feed.push("Look.\n");
      expect(feed.take()).toBe("Look.");
      feed.push("`");
      feed.push("``ts\nconst a = 1;\n```");
      feed.finish();

      expect(feed.take()).toBe("");
      expect(feed.done).toBe(true);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("splitSpeechUnits", () => {
  it("groups sentences within targetUnitChars and rejects invalid sizes", () => {
    expect(() => splitSpeechUnits("Hello.", 0)).toThrow(RangeError);
    expect(splitSpeechUnits("   ")).toEqual([]);
    expect(splitSpeechUnits("One. Two. Three four five six.", 15)).toEqual([
      "One. Two.",
      "Three four five",
      "six.",
    ]);
  });
});

describe("SpeechFeed first clause", () => {
  it("starts speaking at the first natural clause while the sentence is still streaming", () => {
    const feed = new SpeechFeed();
    feed.push("The first question asks, in plain terms, what");
    expect(feed.take()).toBe("The first question asks,");
    feed.push(" diffusion is.");
    expect(feed.take()).toBe("in plain terms, what diffusion is.");
  });

  it("does not cut a short opener or a clause holding maths or code", () => {
    const short = new SpeechFeed();
    short.push("Sure, let's look at it");
    expect(short.take()).toBe("");
    const maths = new SpeechFeed();
    maths.push("Take the value $x$ squared, then");
    expect(maths.take()).toBe("");
  });

  it("does not cut the first clause at a colon, so the voice never stops dead mid-sentence (haiku, r8 eval)", () => {
    const feed = new SpeechFeed();
    feed.push("This deck is about compilers: the programs that turn");
    expect(feed.take()).toBe("");
    feed.push(" code into instructions.");
    expect(feed.take()).toBe("This deck is about compilers: the programs that turn code into instructions.");
  });
});

describe("SpeechFeed takenUpTo", () => {
  it("says how far into the spoken reply each taken chunk reaches", () => {
    const feed = new SpeechFeed();
    feed.push("Look at the top of the stack. ");
    expect(feed.takenUpTo).toBe(0);
    const first = feed.take();
    expect(first).toBe("Look at the top of the stack.");
    const afterFirst = feed.takenUpTo;
    expect(afterFirst).toBeGreaterThanOrEqual("Look at the top of the stack.".length);
    feed.push("Now we pop it off. ");
    feed.finish();
    feed.take();
    expect(feed.takenUpTo).toBeGreaterThan(afterFirst);
    expect(feed.takenUpTo).toBeLessThanOrEqual(feed.caption.spoken.length);
  });
});

describe("SpeechFeed gates (phase 8 decision 11)", () => {
  it("says the words before a closed gate and holds the rest until it opens", async () => {
    const feed = new SpeechFeed();
    feed.push("A compiler reads your code first. ");
    const open = feed.gateAt(feed.caption.spoken.trimEnd().length);
    feed.push("Here is its front end. It turns letters into tokens.");
    feed.finish();
    expect(feed.take()).toBe("A compiler reads your code first.");
    expect(feed.take()).toBe("");
    expect(feed.done).toBe(false);
    const woken = feed.next();
    open();
    await woken;
    expect(feed.takeAll().join(" ")).toBe("Here is its front end. It turns letters into tokens.");
    expect(feed.done).toBe(true);
  });

  it("holds even when the voice is exactly at the gate already", () => {
    const feed = new SpeechFeed();
    feed.push("One. ");
    expect(feed.take()).toBe("One.");
    const open = feed.gateAt(feed.takenUpTo);
    feed.push("Two.");
    feed.finish();
    expect(feed.take()).toBe("");
    open();
    expect(feed.take()).toBe("Two.");
  });

  it("does nothing for a point the voice has already said past, and opening twice is harmless", () => {
    const feed = new SpeechFeed();
    feed.push("One. Two. ");
    expect(feed.take()).toBe("One. Two.");
    const open = feed.gateAt(2);
    feed.push("Three.");
    feed.finish();
    expect(feed.take()).toBe("Three.");
    open();
    open();
  });

  it("drops its gates when the learner talks over the voice", () => {
    const feed = new SpeechFeed();
    feed.push("One. ");
    feed.gateAt(feed.caption.spoken.trimEnd().length);
    feed.push("Two. ");
    expect(feed.take()).toBe("One.");
    feed.skip();
    feed.push("Three.");
    feed.finish();
    expect(feed.take()).toBe("Three.");
  });
});
