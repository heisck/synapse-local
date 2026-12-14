import { describe, expect, it } from "vitest";
import { checkWidgetSpec, shorthandSpec, WIDGET_LIMITS } from "@/lib/widgets/check-widget-spec";
import { describeWidgetCatalog, WIDGET_COMPONENTS } from "@/lib/widgets/widget-catalog";
import { STACK_SPEC } from "./widget-spec-fixtures";


const failure = (raw: unknown) => {
  const result = checkWidgetSpec(raw);
  if (result.ok) throw new Error("expected the spec to be refused");
  return result.error;
};

describe("checkWidgetSpec", () => {
  it("notes controls that only change words, and stays quiet once something is drawn", () => {
    const words = { root: "main", state: { n: 0 }, elements: {
      main: { type: "Stack", children: ["count", "more"] },
      count: { type: "Text", props: { text: { $state: "/n" } } },
      more: { type: "Button", props: { label: "More" }, on: { press: { action: "incrementState", params: { statePath: "/n" } } } },
    } };
    const plain = checkWidgetSpec(words);
    expect(plain.ok && plain.notes).toEqual([expect.stringMatching(/^Its controls only change words: nothing is drawn/)]);
    const drawn = checkWidgetSpec({ ...words, elements: { ...words.elements, count: { type: "Stat", props: { label: "n", value: { $state: "/n" } } } } });
    expect(drawn.ok && drawn.notes).toEqual([]);
  });

  it("accepts a stack with push and pop, filling in missing children", () => {
    const result = checkWidgetSpec(STACK_SPEC);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.elements.view.children).toEqual([]);
      expect(result.notes).toEqual([]);
    }
  });

  it("does not change the spec it was given", () => {
    const copy = structuredClone(STACK_SPEC);
    checkWidgetSpec(copy);
    expect(copy).toEqual(STACK_SPEC);
  });

  it("names an unknown component type and lists the real ones", () => {
    const error = failure({ root: "a", elements: { a: { type: "Carousel", props: {} } } });
    expect(error).toContain('unknown type "Carousel"');
    expect(error).toContain("ArrayView");
  });

  it("reports a child that does not exist", () => {
    expect(failure({ root: "a", elements: { a: { type: "Stack", props: {}, children: ["ghost"] } } })).toContain('"ghost"');
  });

  it("reports a missing root element", () => {
    expect(failure({ root: "nope", elements: { a: { type: "Stack", props: {} } } })).toMatch(/root/i);
  });

  it("accepts every align the renderer draws on both Row and Stack (p1g: Hydrogen's Row align stretch was refused)", () => {
    for (const type of ["Row", "Stack"]) {
      for (const align of ["start", "center", "end", "stretch"]) {
        expect(checkWidgetSpec({ root: "m", elements: { m: { type, props: { align }, children: [] } } }).ok).toBe(true);
      }
    }
  });

  it("reports bad props with the element, type and field", () => {
    const error = failure({ root: "b", elements: { b: { type: "Button", props: { label: 5 } } } });
    expect(error).toContain('element "b" (Button): label');
  });

  it("lets state expressions through without type-checking them", () => {
    const result = checkWidgetSpec({ root: "s", elements: { s: { type: "Slider", props: { value: { $bindState: "/v" }, min: 0, max: 10 } } }, state: { v: 3 } });
    expect(result.ok).toBe(true);
  });

  it("drops unknown props and says so", () => {
    const result = checkWidgetSpec({ root: "t", elements: { t: { type: "Text", props: { text: "hi", colour: "red" } } } });
    expect(result.ok && result.notes[0]).toContain("t.colour");
    expect(result.ok && result.spec.elements.t.props).toEqual({ text: "hi" });
  });

  it("drops a chart or diagram height, since the box sets it, and never offers one", () => {
    const chart = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", labels: ["a"], series: [{ name: "n", values: [1] }], height: 200 }));
    expect(chart.ok && chart.notes[0]).toContain("main.height");
    expect(chart.ok && (chart.spec.elements.main.props as Record<string, unknown>).height).toBeUndefined();
    const diagram = checkWidgetSpec(shorthandSpec("Diagram", { nodes: [{ id: "a" }], height: 300 }));
    expect(diagram.ok && (diagram.spec.elements.main.props as Record<string, unknown>).height).toBeUndefined();
    const lines = describeWidgetCatalog().split("\n");
    for (const name of ["Chart", "Diagram"]) expect(lines.find((line) => line.startsWith(`${name}(`))).not.toContain("height");
  });

  it("moves on/visible written inside props out to the element", () => {
    const result = checkWidgetSpec({ root: "b", elements: { b: { type: "Button", props: { label: "Go", on: { press: { action: "setState", params: { statePath: "/x", value: 1 } } } } } } });
    expect(result.ok).toBe(true);
    if (result.ok) expect((result.spec.elements.b as { on?: unknown }).on).toBeDefined();
  });

  it("refuses a spec nested deeper than its limit with a clear error, instead of running out of stack", () => {
    const deep = JSON.parse("[".repeat(6000) + "]".repeat(6000)) as unknown;
    const check = checkWidgetSpec({ root: "a", elements: { a: { type: "Text", props: { text: "hi", extra: deep } } } });
    expect(check).toEqual({ ok: false, error: `The ui spec nests more than ${WIDGET_LIMITS.depth} levels deep; flatten it.` });
  });

  it("refuses an unknown action", () => {
    expect(failure({ root: "b", elements: { b: { type: "Button", props: { label: "Go" }, on: { press: { action: "launchRocket" } } } } })).toContain('unknown action "launchRocket"');
  });

  it("refuses watch bindings, which could loop on their own state or start turns the learner never asked for", () => {
    const looping = { root: "n", state: { n: 0 }, elements: { n: { type: "Stat", props: { label: "n", value: { $state: "/n" } }, watch: { "/n": { action: "incrementState", params: { statePath: "/n" } } } } } };
    expect(failure(looping)).toContain('element "n": watch is not supported');
    const inProps = { root: "n", elements: { n: { type: "Text", props: { text: "x", watch: { "/n": { action: "tell_tutor", params: { message: "hi" } } } } } } };
    expect(checkWidgetSpec(inProps).ok).toBe(false);
  });

  it("fixes state paths written without the leading slash", () => {
    const result = checkWidgetSpec({ root: "s", state: { step: 1 }, elements: { s: { type: "Stat", props: { label: "Step", value: { $state: "step" } } } } });
    expect(result.ok && result.spec.elements.s.props).toEqual({ label: "Step", value: { $state: "/step" } });
  });

  it("refuses a Button with no on.press, since pressing it would do nothing", () => {
    expect(failure({ root: "b", elements: { b: { type: "Button", props: { label: "Check middle" } } } })).toContain('element "b" (Button) has no on.press');
    expect(checkWidgetSpec({ root: "b", elements: { b: { type: "Button", props: { label: "Soon", disabled: true } } } }).ok).toBe(true);
  });

  it("refuses a Slider or Switch with a fixed value, since moving it would change nothing", () => {
    expect(failure({ root: "r", elements: { r: { type: "Slider", props: { label: "Red", value: 220, min: 0, max: 255 } } } })).toContain('(Slider): value is fixed');
    expect(failure({ root: "w", elements: { w: { type: "Switch", props: { label: "Bold", checked: true } } } })).toContain('(Switch): checked is fixed');
  });

  it("refuses state written as plain text ($high), naming the right form", () => {
    const error = failure({ root: "t", state: { high: 8 }, elements: { t: { type: "Text", props: { text: "High is $high" } } } });
    expect(error).toContain('shows "$high" as plain text');
    expect(error).toContain('{"$state": "/high"}');
  });

  it("leaves inline maths and dollar amounts alone when no state has that name", () => {
    expect(checkWidgetSpec({ root: "t", state: { n: 1 }, elements: { t: { type: "Text", props: { text: "Area $x^2$ costs $5" } } } }).ok).toBe(true);
  });

  it("refuses non-object input with an example of the shape", () => {
    for (const raw of [null, "spec", [], { root: 1, elements: {} }, { root: "a" }]) expect(failure(raw)).toContain('"root"');
  });

  it("refuses an element without a type, and children that are not keys", () => {
    expect(failure({ root: "a", elements: { a: { props: {} } } })).toContain("needs a type");
    expect(failure({ root: "a", elements: { a: { type: "Stack", children: [1] } } })).toContain("children must be a list");
  });

  it("refuses state that is not an object", () => {
    expect(failure({ root: "a", elements: { a: { type: "Stack" } }, state: [1] })).toContain("state must be an object");
  });

  it("refuses an oversized spec and too many elements", () => {
    expect(failure({ root: "a", elements: { a: { type: "Text", props: { text: "x".repeat(WIDGET_LIMITS.specChars) } } } })).toContain("under");
    const many = Object.fromEntries(Array.from({ length: WIDGET_LIMITS.elements + 1 }, (_, i) => [`e${i}`, { type: "Text", props: { text: "x" } }]));
    expect(failure({ root: "e0", elements: many })).toContain(`most is ${WIDGET_LIMITS.elements}`);
  });

  it("shows at most a few problems and counts the rest", () => {
    const bad = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`b${i}`, { type: "Button", props: {} }]));
    const error = failure({ root: "b0", elements: bad });
    expect(error).toMatch(/\(\d+ more\)/);
  });
});

describe("shorthandSpec", () => {
  it("wraps one component's props as a whole spec", () => {
    expect(checkWidgetSpec(shorthandSpec("Stat", { label: "Size", value: 3 })).ok).toBe(true);
  });
});

describe("describeWidgetCatalog", () => {
  it("lists every component on one short line each", () => {
    const text = describeWidgetCatalog();
    for (const name of Object.keys(WIDGET_COMPONENTS)) expect(text).toContain(`${name}(`);
    expect(text).toContain("label: string");
    expect(text.length).toBeLessThan(4000);
  });
});

describe("computed values", () => {
  it("accepts a known function and refuses an unknown one by name", () => {
    const spec = (fn: string) => ({ root: "s", elements: { s: { type: "Stat", props: { label: "Size", value: { $computed: fn, args: { of: { $state: "/stack" } } } } } }, state: { stack: [] } });
    expect(checkWidgetSpec(spec("count")).ok).toBe(true);
    const result = checkWidgetSpec(spec("length"));
    expect(!result.ok && result.error).toContain('unknown function "length"');
  });
});

describe("media and data components", () => {
  const one = (type: string, props: unknown) => checkWidgetSpec(shorthandSpec(type, props));
  const error = (type: string, props: unknown) => { const r = one(type, props); return r.ok ? null : r.error; };

  it("accepts an image with alt text and refuses an unsafe link", () => {
    expect(one("Image", { url: "https://upload.wikimedia.org/x/Heart.jpg", alt: "A human heart" }).ok).toBe(true);
    expect(error("Image", { url: "http://192.168.0.1/x.png", alt: "x" })).toContain("url: must start with https://");
    expect(error("Image", { url: "https://upload.wikimedia.org/x.png" })).toContain("alt");
  });

  it("accepts numbered marks on a picture with a highlight bound to state, and refuses a mark off the picture", () => {
    const heart = { url: "https://upload.wikimedia.org/x/Heart.jpg", alt: "A human heart" };
    const marks = [{ x: 32, y: 40, label: "Right atrium" }, { x: 66, y: 72, label: "Left ventricle" }];
    const spec = { root: "pic", state: { part: 0 }, elements: { pic: { type: "Image", props: { ...heart, marks, highlight: { $state: "/part" } } } } };
    const checked = checkWidgetSpec(spec);
    expect(checked.ok && checked.spec.elements.pic.props).toMatchObject({ marks, highlight: { $state: "/part" } });
    expect(error("Image", { ...heart, marks: [{ x: 120, y: 40, label: "Off the edge" }] })).toContain("marks");
    expect(error("Image", { ...heart, marks: [{ x: 10, y: 40, label: "" }] })).toContain("label");
  });

  it("accepts YouTube and video files, refuses other pages", () => {
    expect(one("Video", { url: "https://youtu.be/dQw4w9WgXcQ" }).ok).toBe(true);
    expect(error("Video", { url: "https://example.com/watch" })).toContain("YouTube link");
  });

  it("reads chart rows with xKey and yKeys, and one values list with its unit, into labels and series", () => {
    const rows = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ country: "India", pop: 1.4, area: 3.3 }, { country: "China", pop: 1.4, area: 9.6 }], xKey: "country", yKeys: ["pop", "area"] }));
    expect(rows.ok && rows.spec.elements.main.props).toEqual({ type: "bar", labels: ["India", "China"], series: [{ name: "pop", values: [1.4, 1.4] }, { name: "area", values: [3.3, 9.6] }] });
    expect(rows.ok && rows.notes).toEqual([]);
    const single = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ x: "a", y: 2 }], xKey: "x", yKey: "y" }));
    expect(single.ok && single.spec.elements.main.props).toMatchObject({ labels: ["a"], series: [{ name: "y", values: [2] }] });
    const values = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", labels: ["India", "China"], values: [1.43, 1.41], unit: "billion people" }));
    expect(values.ok && values.spec.elements.main.props).toEqual({ type: "bar", labels: ["India", "China"], series: [{ name: "billion people", values: [1.43, 1.41] }], yLabel: "billion people" });
  });

  it("reads the chart shapes other libraries use: kind for type, label/value rows, Chart.js datasets, series data (2026-12-10)", () => {
    const sonnet = checkWidgetSpec(shorthandSpec("Chart", { kind: "bar", data: [{ label: "Mid-sem", value: 30 }, { label: "Final", value: 60 }] }));
    expect(sonnet.ok && sonnet.spec.elements.main.props).toEqual({ type: "bar", labels: ["Mid-sem", "Final"], series: [{ name: "value", values: [30, 60] }] });
    const chartJs = checkWidgetSpec(shorthandSpec("Chart", { type: "line", labels: ["a", "b"], datasets: [{ label: "sales", data: [1, 2] }] }));
    expect(chartJs.ok && chartJs.spec.elements.main.props).toEqual({ type: "line", labels: ["a", "b"], series: [{ name: "sales", values: [1, 2] }] });
    const echarts = checkWidgetSpec(shorthandSpec("Chart", { labels: ["a", "b"], series: [{ name: "n", data: [3, 4] }] }));
    expect(echarts.ok && echarts.spec.elements.main.props).toEqual({ type: "bar", labels: ["a", "b"], series: [{ name: "n", values: [3, 4] }] });
  });

  it("still refuses a chart kind it does not know and label/value rows whose values are words", () => {
    expect(checkWidgetSpec(shorthandSpec("Chart", { kind: "radar", labels: ["a"], series: [{ name: "n", values: [1] }] })).ok).toBe(false);
    const words = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ label: "a", value: "lots" }] }));
    expect(!words.ok && words.error).toMatch(/series\.0\.values\.0/);
  });

  it("reads diagram edges sent as pairs and nodes sent as names, and still refuses an edge to a missing node", () => {
    const pairs = checkWidgetSpec(shorthandSpec("Diagram", { nodes: ["sense", { id: "act", label: "Act" }], edges: [["sense", "act", "then"]] }));
    expect(pairs.ok && pairs.spec.elements.main.props).toEqual({ nodes: [{ id: "sense", label: "sense" }, { id: "act", label: "Act" }], edges: [{ from: "sense", to: "act", label: "then" }] });
    expect(checkWidgetSpec(shorthandSpec("Diagram", { nodes: ["a"], edges: [["a", "ghost"]] })).ok).toBe(false);
    expect(checkWidgetSpec(shorthandSpec("Diagram", { nodes: ["a"], edges: [["a"]] })).ok).toBe(false);
  });

  it("still refuses a read chart whose values are wrong, and leaves series that were sent alone", () => {
    const words = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ x: "a", y: "lots" }], xKey: "x", yKeys: ["y"] }));
    expect(!words.ok && words.error).toMatch(/series\.0\.values\.0/);
    const missingKey = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ x: "a", y: 1 }], xKey: "x", yKeys: ["z"] }));
    expect(missingKey.ok).toBe(false);
    const both = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", labels: ["a"], series: [{ name: "n", values: [1] }], values: [9] }));
    expect(both.ok && both.spec.elements.main.props).toMatchObject({ series: [{ name: "n", values: [1] }] });
    expect(both.ok && both.notes.join(" ")).toContain("main.values");
    const noKeys = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ x: "a", y: 1 }] }));
    expect(noKeys.ok && noKeys.spec.elements.main.props).toMatchObject({ labels: ["a"], series: [{ values: [1] }] });
    const unreadRows = checkWidgetSpec(shorthandSpec("Chart", { type: "bar", data: [{ country: "a", pop: 1 }] }));
    expect(!unreadRows.ok && unreadRows.error).toMatch(/labels/);
  });

  it("checks charts: one value per label, one series for pie, numeric x for scatter", () => {
    const chart = { type: "bar", labels: ["A", "B"], series: [{ name: "n", values: [1, 2] }] };
    expect(one("Chart", chart).ok).toBe(true);
    expect(error("Chart", { ...chart, series: [{ name: "n", values: [1] }] })).toContain("has 1 values but there are 2 labels");
    expect(error("Chart", { ...chart, type: "pie", series: [chart.series[0], chart.series[0]] })).toContain("exactly one series");
    expect(error("Chart", { ...chart, type: "scatter" })).toContain("must be numbers");
    expect(error("Chart", { ...chart, type: "scatter", labels: [1, 2], series: Array(4).fill({ name: "s", values: [1, 2] }) })).toContain("at most 3 series");
  });

  it("checks diagrams: unique ids and edges between real nodes", () => {
    expect(one("Diagram", { nodes: [{ id: "A" }, { id: "B" }], edges: [{ from: "A", to: "B" }] }).ok).toBe(true);
    expect(error("Diagram", { nodes: [{ id: "A" }], edges: [{ from: "A", to: "Q" }] })).toContain('no node "Q"');
    expect(error("Diagram", { nodes: [{ id: "A" }, { id: "A" }] })).toContain("used twice");
  });

  it("says which value was sent when a prop must be one of a list (2026-12-09 eval log: 8 chart refusals, value unknown)", () => {
    expect(error("Chart", { type: "histogram", labels: ["a"], series: [{ name: "n", values: [1] }] })).toContain('type: Invalid option: expected one of "bar"|"line"|"area"|"pie"|"scatter" (got "histogram")');
  });

  it("says what a wrong-typed prop got, and which keys an object had when a field is missing (2026-12-09 haiku quiz refusal named neither)", () => {
    const q = { question: "Which plate comes off?", options: ["Top", "Bottom"] };
    expect(error("Quiz", { questions: [{ ...q, answer: [0] }] })).toContain("questions.0.answer: is the 0-based index of the right option, a number: 0 for the first (got [0])");
    expect(error("Quiz", { questions: [{ ...q, right: 0 }] })).toContain("(missing; it has question, options, right)");
    expect(error("Quiz", { questions: [{ ...q }, { ...q, right: 1 }] })).toMatch(/has question, options\); element "main" \(Quiz\): questions\.1\.answer/);
  });

  it("reads the answer under another name only when answer is missing and one alias is given (2026-12-09: haiku sent answerIndex, refused twice)", () => {
    const q = { question: "Which plate comes off first?", options: ["Bottom", "Top"] };
    const drawn = (question: Record<string, unknown>) => {
      const checked = one("Quiz", { questions: [question] });
      return checked.ok ? (checked.spec.elements.main.props as { questions: Array<{ answer: unknown }> }).questions[0].answer : checked.error;
    };
    expect(drawn({ ...q, answerIndex: 1 })).toBe(1);
    expect(drawn({ ...q, correct_answer: "Top" })).toBe(1);
    expect(drawn({ ...q, answer: 0, answerIndex: 1 })).toBe(0);
    expect(drawn({ ...q, answerIndex: 1, correct: 0 })).toContain("(missing; it has question, options, answerIndex, correct)");
    expect(drawn({ ...q, answerIndex: 5 })).toContain("0 to 1");
  });

  it("checks quizzes: the answer must be one of the options", () => {
    const q = { question: "2+2?", options: ["3", "4"], answer: 1 };
    expect(one("Quiz", { questions: [q] }).ok).toBe(true);
    expect(error("Quiz", { questions: [{ ...q, answer: 2 }] })).toContain("0 to 1");
    expect(error("Quiz", { questions: [{ ...q, options: ["only"] }] })).toContain("options");
  });

  it("reads a quiz answer given as its option's text, a digit or a letter as that option's index, and draws the index (2026-12-09 eval log)", () => {
    const drawnAnswer = (answer: unknown, options = ["Last in, first out", "First in, first out"]) => {
      const checked = one("Quiz", { questions: [{ question: "A queue is?", options, answer }] });
      return checked.ok ? (checked.spec.elements.main.props as { questions: Array<{ answer: unknown }> }).questions[0].answer : checked.error;
    };
    expect(drawnAnswer(" FIRST IN, FIRST OUT ")).toBe(1);
    expect(drawnAnswer("1")).toBe(1);
    expect(drawnAnswer("b")).toBe(1);
    expect(drawnAnswer("the second one")).toContain("0-based index of the right option, a number");
    expect(drawnAnswer("7")).toContain("0 to 1");
    // "4" names the option "4", and "1" is no option's text: both clear. "0" is option 1's text and option 0's index.
    expect(drawnAnswer("4", ["3", "4"])).toBe(1);
    expect(drawnAnswer("0", ["1", "0"])).toContain("0-based index of the right option, a number");
  });
});
