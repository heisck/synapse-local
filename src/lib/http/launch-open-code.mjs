// One-time codes that open the app and earn the launch cookie (phase 10 decision 6). The launcher used to put the
// launch token itself in the window's address, but a browser's command line is readable by every user on the machine
// (`/proc/<pid>/cmdline`, `ps`). A code is worth one cookie, for a few minutes, so reading it off the command line after
// the window opened gains nothing. Plain JavaScript because the launcher (`scripts/start-synapse-app.mjs`) and the
// proxy (`src/proxy.ts`) both use it.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** How long a window has to open its code: a cold browser on a slow machine can take tens of seconds. */
export const OPEN_CODE_LIFETIME_MS = 3 * 60_000;

const mac = (token, body) => createHmac("sha256", token).update(body).digest();

/**
 * A code for `/?launch=<code>`: when it expires, a random nonce, and an HMAC of both keyed by the launch token, so
 * only a holder of the token can make one.
 * @param {string} token
 * @param {{ now?: number, lifetimeMs?: number }} [options]
 * @returns {string}
 */
export function makeLaunchOpenCode(token, { now = Date.now(), lifetimeMs = OPEN_CODE_LIFETIME_MS } = {}) {
  const body = `${now + lifetimeMs}.${randomBytes(16).toString("base64url")}`;
  return `${body}.${mac(token, body).toString("base64url")}`;
}

/**
 * True, once, for an unexpired code made with `token`. `spent` maps the nonces already used to when they expire; this
 * adds the new one and forgets expired ones.
 * @param {string} code
 * @param {string} token
 * @param {{ spent: Map<string, number>, now?: number }} options
 * @returns {boolean}
 */
export function acceptLaunchOpenCode(code, token, { spent, now = Date.now() }) {
  const [expiresText, nonce, supplied, ...rest] = code.split(".");
  if (rest.length || !nonce || !supplied || !/^\d{1,16}$/.test(expiresText)) return false;
  const expected = mac(token, `${expiresText}.${nonce}`);
  const given = Buffer.from(supplied, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  for (const [old, expiresAt] of spent) if (expiresAt <= now) spent.delete(old);
  const expiresAt = Number(expiresText);
  if (expiresAt <= now || spent.has(nonce)) return false;
  spent.set(nonce, expiresAt);
  return true;
}
