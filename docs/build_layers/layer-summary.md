That completes the architecture of **Synapse Offline — the open-source, local-first AI learning workstation.**

Now we need to choose the technologies that will make it feel incredibly fast, responsive, and professional.

My recommendation is a **TypeScript + Rust + Python architecture**, with Next.js handling the interface, Rust handling performance-critical local operations, and Python handling the existing OCR and Pocket TTS pipelines.

The goal isn't to use the fastest language everywhere. It's to eliminate unnecessary processing, minimize communication between components, and keep the interface responsive even when the AI is working.

## **Layer 5 — Technology stack**

| Component             | Recommended technology               | Why                                                 |
| --------------------- | ------------------------------------ | --------------------------------------------------- |
| Web application       | Next.js + TypeScript                 | Modern interface and application structure          |
| Styling               | Tailwind CSS                         | Consistent, efficient styling                       |
| Animations            | Motion + GSAP                        | Smooth layout changes and advanced transitions      |
| UI components         | shadcn/ui + Radix UI                 | Accessible, customizable components                 |
| Local backend         | Rust                                 | Fast file operations, process management, streaming |
| OCR and labeling      | Existing Synapse pipeline            | Reuse working implementation                        |
| Voice synthesis       | Pocket TTS + Python                  | Reuse existing real-time audio pipeline             |
| Provider integrations | Rust adapters                        | Connect to supported CLI interfaces                 |
| Document rendering    | PDF.js and relevant document viewers | Display original documents                          |
| Mathematics           | KaTeX                                | Fast mathematical rendering                         |
| Tables and rich text  | React-based renderers                | Stream and display structured responses             |
| Local state           | Zustand                              | Lightweight UI and workspace state                  |
| Local persistence     | Filesystem                           | No database server required                         |

I would avoid introducing Redis, cloud storage, message queues, or a separate microservice for every feature.

The latest stable release I found is **Next.js 16.4**, released October 6, 2026. It includes improvements to compilation, Turbopack output size, and development tooling.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://nextjs.org\&sz=32)

The React Framework



## **How the components communicate**

**Next.js 16.4 + React + TypeScript**

Mascot • slides • spatial canvas • quizzes • animations

Local WebSocket + HTTP

**Rust local engine**

Workspace state • file access • CLI routing • tool execution

**AI providers**

Codex, Claude, Gemini, others

**Python workers**

OCR • labeling • Pocket TTS

For the interface, I'd use Motion as the primary animation library. Its layout animations are designed for smooth resizing, repositioning, and interruptible transitions—particularly useful when the model rearranges slides and explanations while speaking.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://motion.dev\&sz=32)

Motion for React



GSAP can handle more elaborate mascot or choreographed animations, but we shouldn't run both libraries on the same properties unnecessarily.

## **Performance targets**

These are engineering goals to benchmark, not guaranteed results.

| Operation                     | Initial target                              |
| ----------------------------- | ------------------------------------------- |
| Local tool dispatch           | Under 20 ms                                 |
| Basic visual state update     | Under 50 ms                                 |
| Workspace animation           | 60 FPS                                      |
| Slide navigation, cached      | Under 100 ms                                |
| Model response to first audio | Measure per provider                        |
| OCR page switching            | Immediate cancellation and reprioritization |

The largest unpredictable delays will likely come from remote model inference, OCR, and speech synthesis—not from React rendering.

## **One architectural choice I'd make**

**Don't build all three backend languages at once.**

Start with Next.js, TypeScript, and the existing Python components. Implement one complete end-to-end interaction: speak, invoke a provider, display a slide, move it, and hear the streamed response.

Then introduce Rust where benchmarks demonstrate a meaningful benefit, particularly for CLI process management, filesystem operations, and scheduling. That avoids creating an unnecessary maintenance burden in a project explicitly designed to be lightweight.

Also, because this is a local-only application, we'll need to package the runtime carefully. Next.js can serve the localhost interface, but filesystem access, CLI authentication, microphone permissions, and native Python dependencies must work reliably across supported operating systems.

**So the five layers are now defined:**

1. Real-time conversation and Pocket TTS.
2. Local workstations, OCR, and visual controls.
3. Page intelligence and native capability rendering.
4. Spatial learning and periodic quizzes.
5. High-performance local runtime and animated Next.js interface.

The next step is to turn these five layers into a single engineering specification with component boundaries, tool contracts, performance benchmarks, and an implementation order. That will give us a clear blueprint before writing code.