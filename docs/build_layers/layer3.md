Yes. I understand Layer 3. And there's an important architectural principle emerging from everything you've described:

**Synapse Offline shouldn't recreate the intelligence or capabilities of Codex, Claude, or Gemini. It should provide the learning context, visual interface, and controls that allow those existing capabilities to work together.**

## **Layer 3 — Slide intelligence and native capability rendering**

**Local document — 400 pages**

OCR • labeling • page summaries • page index

**Document map**

Short summaries of all processed pages

**Page details**

Full content only when requested

**Selected AI provider**

Uses document tools + its existing native capabilities

Synapse rendering layer

Tables

Equations

Steps

Code

Controls

Text

## **1. Every page has two levels of information**

**Level A — Lightweight page index**

A compact description of each page, including its page number, topic, content type, and brief summary.

For example:

| Page | Classification    | Brief description          |
| ---- | ----------------- | -------------------------- |
| 1    | Cover             | Introduction to physiology |
| 2    | Contents          | Chapter outline            |
| 3    | Objectives        | Learning outcomes          |
| 4    | Introduction      | Basic membrane physiology  |
| 5    | Learning material | Resting membrane potential |
| 6    | Learning material | Action potential mechanism |

This allows the model to answer questions about the document's structure without reading every page in full.

**Level B — Detailed page content**

When the model needs to teach page 5, it retrieves that page's OCR, labels, layout, and relevant metadata.

It doesn't automatically load all 400 pages into its context.

One detail to preserve: the page index will initially be incomplete while OCR is running. The model should know which pages have actually been processed rather than pretending it has already inspected the entire document.

## **2. The model navigates and teaches incrementally**

The model can retrieve page summaries, identify where learning material begins, navigate to a specific page, and retrieve additional pages when necessary.

If you say, "Take me to where the actual lecture starts," it can consult the page index and navigate accordingly.

If you ask for a 400-page summary, it can use a hierarchical approach: inspect the document map, retrieve important sections, and produce a summary appropriate to the available coverage.

**The system should expose what the model knows, what it hasn't inspected, and what remains unprocessed.** That supports honest responses without requiring a lengthy personality prompt.

## **3. Reuse native capabilities instead of duplicating them**

This is the part I particularly understand.

| Existing provider capability | Synapse's responsibility         |
| ---------------------------- | -------------------------------- |
| Web search                   | Display relevant results         |
| Markdown tables              | Render tables                    |
| Mathematical notation        | Render equations                 |
| Code generation              | Display code                     |
| Python execution             | Present outputs, where supported |
| Structured responses         | Render appropriate UI            |
| Reasoning and explanations   | Stream text and voice            |

There is one technical distinction: a provider's CLI being able to display something in its own terminal doesn't automatically mean it exposes a reusable UI component or structured output.

So we'll need a lightweight **output adapter** that consumes whatever the provider actually exposes. For tables and equations, this might mean rendering Markdown or LaTeX rather than copying the provider's internal renderer. That is presentation work, not rebuilding the model's intelligence.

Similarly, we won't assume every provider exposes the same web-search, execution, or interactive UI capabilities.

## **4. Progressive teaching through visual control**

Your example of solving a question step by step is particularly important.

**Illustrative learning workspace**

Step 1 of 3

QUESTION

Solve \\(2x + 6 = 14\\)

CURRENT STEP

\\[ 2x = 14 - 6 \\]

Subtract 6 from both sides to isolate the term containing \\(x\\).

Remaining steps hidden

Next step&#x20;

In the actual application, the model would control when each step appears. The interface wouldn't reveal the entire solution prematurely.

That means we need to distinguish between **generating a complete solution internally** and **presenting that solution progressively**.

## **5. Keep the system instructions minimal**

Your target of roughly 100–500 tokens makes sense as a design constraint, although we should benchmark it rather than enforce an arbitrary limit.

The model needs to know only the essential things: what Synapse is, what local tools are available, how to access the current document, and that its responses are spoken aloud.

Tool schemas should communicate their own arguments and behavior. We shouldn't repeat lengthy instructions describing what every tool does.

The user can also choose a name for the assistant without forcing a particular personality.

## **Where we stand**

**Layer 1 — Conversation and voice**

CLI providers, native-audio experiments, streaming Pocket TTS

**Layer 2 — Workstations and visual control**

Local files, active-document OCR, model-controlled layout

**Layer 3 — Document intelligence and rendering**

Page indexes, selective retrieval, native output rendering, progressive teaching

These are the three layers we've defined conceptually, not implemented yet.

The central philosophy is clear: **make the local application extremely lightweight, give the model precise tools and document context, reuse its existing capabilities, and let the model drive the learning experience naturally.**
