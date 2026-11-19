# Speak text through the local voice helper (Pocket TTS) into a 48 kHz mono WAV, padded with silence, for Chrome's fake mic.
import json, sys, struct, urllib.request, wave, array
text, out = sys.argv[1], sys.argv[2]
req = urllib.request.Request("http://127.0.0.1:18230/v1/audio/speech", data=json.dumps({"input": text, "voice": "eponine", "engine": "pocket-tts"}).encode(), headers={"Content-Type": "application/json"})
with urllib.request.urlopen(req, timeout=120) as r:
    ctype = r.headers.get("Content-Type", ""); rate = int(r.headers.get("X-Sample-Rate", "24000")); data = r.read()
if "framed" in ctype:
    raise SystemExit("framed response; ask for plain pcm")
pcm = array.array("h"); pcm.frombytes(data[: len(data) // 2 * 2])
# upsample 24k -> 48k by repeating samples
up = array.array("h"); [up.extend((s, s)) for s in pcm] if rate == 24000 else up.extend(pcm)
rate_out = 48000 if rate == 24000 else rate
silence = array.array("h", [0] * int(rate_out * 1.0))
lead = array.array("h", [0] * int(rate_out * 8.0))
with wave.open(out, "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate_out)
    w.writeframes((lead + up + silence).tobytes())
print(out, round((len(up) + 2 * len(silence)) / rate_out, 2), "s", ctype, rate)
