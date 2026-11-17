Yes, I understand. This second layer is where the open-source Synapse becomes more than a voice chatbot. It becomes a **voice-controlled, AI-operated visual learning workspace**.

And the important distinction is that **the AI doesn't own the files or the interface. The local application owns them, and the AI controls them through tools.**

Here's how I'm interpreting everything you've described.

## **Layer 2 — Workstations, OCR, and visual control**

**Local workstation**

Name + absolute file path

No upload • No bucket • Original file stays in place

Active document engine

Page rendering

OCR + labeling

Layout metadata

Only the active document is processed. Visible page takes priority.

**AI tool-control layer**

Provider-specific tool definitions, shared behavior

Morphing workspace

Slide viewer

Synapse mascot

The model can show, hide, resize, reposition, and zoom content

## **1. Workstations replace uploads**

A workstation is simply a reference to an existing local document.

For example:

**Physiology II**

Active

/home/user/Documents/Physiology-II.pdf

Document

Original local file

OCR processing

Active document only

When the user switches workstations, processing for the previous document is cancelled or suspended. The new document becomes the priority.

One implementation detail: although we won't duplicate the original file, we may still need small local caches for extracted text, page geometry, and OCR results. These can be stored locally without a database server or cloud storage.

## **2. OCR follows Synapse's existing priority system**

The processing hierarchy is:

1. Currently visible page.
2. Pages immediately needed for navigation or conversation.
3. Remaining pages sequentially, while the workstation remains active.

If the user jumps to page 47, page 47 immediately becomes the highest priority.

The OCR engine should also be able to cancel outdated work, so the CPU or GPU doesn't continue processing pages the user no longer needs.

## **3. The AI controls the workspace through tools**

You want simple, predictable tools, not a large complicated tool catalogue.

A possible internal grouping:

| Tool group     | Capabilities                                         |
| -------------- | ---------------------------------------------------- |
| Document       | Open document, show page, hide page, navigate        |
| Layout         | Position, resize, fullscreen, split view             |
| Viewport       | Zoom, pan, focus on labeled content                  |
| Perception     | Read active page, inspect labeled regions            |
| Screen sharing | Enable or disable access to permitted screen content |

These are conceptual groupings, not final tool definitions.

For example, the user says:

> Put page 12 on the left, make it occupy half the screen, and keep the mascot on the right.

The model executes the appropriate tools, and the interface animates to the requested layout.

## **4. Displaying a slide is not the same as seeing it**

This is one of your most important distinctions.

**Displaying:** The model tells the application to show a slide. It does not necessarily receive the slide's content.

**Perceiving:** The model requests the current slide's structured content through the OCR and labeling engine.

That structured content could look something like this:

```
{
  "page": 12,
  "elements": [
    {
      "id": "heading_1",
      "type": "heading",
      "text": "Action Potential",
      "box": [0.08, 0.05, 0.70, 0.10]
    },
    {
      "id": "example_1",
      "type": "example",
      "text": "Example 1...",
      "box": [0.12, 0.45, 0.76, 0.25]
    }
  ]
}
```

The coordinates are normalized relative to the page, so the application knows exactly where each element is.

That allows a command such as "zoom into Example 1" to resolve to a specific region without requiring the model to interpret an entire screenshot.

However, OCR alone won't fully describe diagrams, graphs, photographs, or spatial relationships. For those cases, we should preserve an optional, targeted image-perception fallback rather than assuming text and coordinates can always replace vision.

## **5. Different providers, consistent tool behavior**

I understand your idea of adapting tool descriptions to each provider.

I'd structure it as **one canonical tool contract with provider-specific adapters**, rather than maintaining separate independent implementations.

For instance:

- Claude receives a tool definition in its supported format.
- Gemini receives the equivalent definition in its supported format.
- Codex receives a compatible interface through whatever extension mechanism its CLI supports.

The behavior and validation remain identical.

This is especially important when using fast, low-reasoning models. We should test whether they can reliably select tools, supply valid arguments, and recover from errors without requiring long instructions.

## **6. The model knows it's speaking**

We retain a short instruction telling the model that its responses are delivered through a streaming voice interface.

It should use natural spoken language, avoid unnecessarily reading out markup or JSON, and coordinate visual actions with what it's saying.

For example, "I'm bringing up Example 2 now. Look at the second line."

That's different from forcing the model into a rigid tutoring personality.

## **7. Testing is part of the architecture**

We'll test tool selection, arguments, state changes, layout animations, OCR targeting, cancellation, and voice synchronization.

In particular, we'll test with the **fastest practical models at low reasoning effort**, not just powerful models that can compensate for ambiguous tool definitions.

That way, the interface works reliably because the tools are well designed, not because the model is doing unnecessary reasoning.

So we now have:

**Layer 1:** Provider routing, voice input, streaming responses, and Pocket TTS.

**Layer 2:** Local workstations, active-document OCR, structured perception, and AI-controlled morphing interface.

I also understand that we are still defining the architecture, not writing the implementation yet. We'll reuse the relevant working components from Synapse and test the new integration piece by piece.
