interface SseEvent {
  event: string;
  data: string;
}

/** Parses complete Server-Sent Event blocks from a chunked UTF-8 byte stream. */
export async function* readServerSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let event = "message";
  let data: string[] = [];
  let partialLine = "";
  let ended = false;

  try {
    while (!ended) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (error) {
        ended = true; // The stream itself failed. Cancelling it would report the same error again.
        throw error;
      }
      const { done, value } = result;
      ended = done;
      // A canvas can span thousands of chunks. Scan only the new bytes, joining each line once.
      const lines = decoder.decode(value, { stream: !done }).split("\n");
      if (done) lines.push(""); // Dispatch a final event even without its blank line.
      for (let i = 0; i < lines.length; i++) {
        if (!done && i === lines.length - 1) {
          partialLine += lines[i];
          break;
        }
        const raw = partialLine + lines[i];
        partialLine = "";
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (!line) {
          if (data.length) yield { event, data: data.join("\n") };
          event = "message";
          data = [];
        }
      }
    }
  } finally {
    if (!ended) {
      void reader.cancel().catch((error: unknown) => console.warn("[ReplyStream] could not cancel the unfinished response", { error }));
    }
    reader.releaseLock();
  }
}
