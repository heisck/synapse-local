Yes, I understand. This is **Layer 4: Spatial Intelligence, Persistent Visual Context, and Interactive Quizzing.**

The biggest idea here is that **the AI isn't just generating answers. It's organizing a live learning environment while having a conversation with you.**

## **1. Spatial intelligence — the screen becomes a canvas**

The model can independently control different regions of the workspace.

For example, you say:

"Find the worked example on iterative methods, put it on the right, put your solution on the top left, and explain the first step underneath."

**Illustrative Synapse workspace**

Step 1

SOLUTION • TOP LEFT

Jacobi iteration

\\[ x^{(k+1)}=D^{-1}(b-(L+U)x^{(k)}) \\]

Step 1

EXPLANATION • BOTTOM LEFT

Start with an initial estimate, then calculate the next approximation using the Jacobi formula.

REFERENCE SLIDE • RIGHT

Worked Example

\\[ Ax=b \\]

\\[ x^{(0)}=(0,0,0) \\]

Step 1 highlighted

\\[ x_1^{(1)}=frac{b_1-a\_{12}x_2^{(0)}-a\_{13}x_3^{(0)}}{a\_{11}} \\]

Mascot remains available for voice interaction

The model can then modify just one region without destroying the others.

For example, "Keep the solution, but replace the explanation with a simpler one."

Only the explanation changes.

## **2. Persistent visual elements**

This is another important addition.

Every object displayed in the workspace should have an identity.

For example:

| Element ID         | Content                 | Position    |
| ------------------ | ----------------------- | ----------- |
| `reference_slide`  | Worked example, page 24 | Right, 50%  |
| `solution_step_1`  | First calculation       | Top left    |
| `step_explanation` | Explanation of step 1   | Bottom left |
| `mascot`           | Voice interaction       | Floating    |

This enables the model to:

- Create and position content.
- Update or replace specific content.
- Copy existing content to another region.
- Reference previously generated explanations.
- Preserve content while changing the layout.

**The important architectural decision:** visual state should live in the local application, not exclusively in the model's conversation context.

That way, the model can retrieve an existing element by ID instead of repeatedly receiving all its contents.

We can also maintain a lightweight history of visual changes so earlier explanations can be recovered.

## **3. Periodic quizzing**

You want an optional quiz system that activates after a configurable number of conversational turns.

**Periodic quizzing**

Illustrative configuration

Enabled

Quiz after every

10 turns

20 turns

30 turns

Interaction mode

Talk through the answer

Solve manually

Guided step-by-step

These settings describe the intended application behavior; they aren't connected to Synapse yet.

The quiz should draw from what the learner has actually covered, not randomly from the entire document.

And a conversational turn should have a precise definition so tool calls and background operations don't accidentally count as separate learning turns.

## **4. Real-time collaborative problem solving**

This is slightly different from ordinary quizzing.

You want to be able to dictate a calculation and have the screen update as you're speaking.

For example:

**You:** "Write x equals two divided by four."

The workspace displays:

\\[ x=\frac{2}{4} \\]

**You:** "Now simplify that."

The workspace updates:

\\[ x=\frac{2}{4}=\frac12 \\]

The model can also provide hints, correct mistakes, or wait for the learner's next instruction.

There's a technical consideration here: if we route every spoken fragment through a remote reasoning model, latency may make the writing feel delayed. We should benchmark whether a lightweight local transcription and command path is needed for truly immediate updates, while the main model handles reasoning.

## **5. What this adds to the architecture**

Layer 4 introduces three major systems:

- **Spatial state manager:** Maintains objects, coordinates, layouts, and references independently of the model's context.
- **Visual action tools:** Let the model create, move, update, replace, focus, and remove objects through a consistent interface.
- **Learning interaction controller:** Tracks conversational turns, quiz intervals, learner responses, and step-by-step progress.

These can all be lightweight local modules. They don't require Redis, a hosted database, or additional model services.

And I understand your testing requirement: we need to verify not only whether the model can call these tools, but whether it can reliably coordinate several actions using fast models with minimal reasoning.

**One principle I'd preserve throughout:** the model decides *what* to display and *where*; the application handles rendering, animation, validation, and state. That separation gives us the flexibility you're describing without making the tools unnecessarily complicated.
