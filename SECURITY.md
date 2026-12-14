# Security

## Reporting a problem

Please report a security problem privately: open the repository's **Security** tab on GitHub and choose **Report a vulnerability**. Do not open a public issue for it.

Say what an attacker can do, the steps to reproduce it, and the version (`synapse-local --version` or `package.json`). You should hear back within a week.

## Supported versions

Only the newest release on the npm `beta` tag gets fixes. Update with `synapse-local update`.

## What Synapse Local protects

Synapse Local runs on your own machine and talks only to `127.0.0.1`. The parts that matter for security:

- **The local API.** Every `/api` request must come from the app's own page and carry the cookie the launcher's window received for a one-time launch code. Another web page you visit, or another program on the machine without that cookie, cannot drive the app. This holds for the installed app (`synapse-local`); `npm run dev` runs without a launch key and relies on the same-site check alone.
- **Your AI CLI's sign-in.** Synapse runs your own, unmodified CLI. It never reads, copies, stores or forwards its login files or tokens, and never calls a provider's API with them.
- **Model-made widgets.** HTML a model writes runs in a sandboxed frame with a strict content security policy.
- **Your files.** Documents, recordings, OCR output and progress stay on your machine.

How it is built: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#security-boundary).

## Out of scope

- Anything that needs an attacker who can already run code as your user, or read your files.
- What the AI provider does with the text your CLI sends it; that is between you and the provider.
