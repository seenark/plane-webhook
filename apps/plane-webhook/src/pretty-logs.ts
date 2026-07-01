import { formatPlaneWebhookLogLine } from "./pretty-log";

const decoder = new TextDecoder();
let buffered = "";

for await (const chunk of process.stdin) {
  buffered += decoder.decode(chunk, { stream: true });
  const lines = buffered.split("\n");
  buffered = lines.pop() ?? "";

  for (const line of lines) {
    const formatted = formatPlaneWebhookLogLine(line);
    if (formatted) {
      process.stdout.write(`${formatted}\n`);
    }
  }
}

const tail = buffered.trimEnd();
if (tail) {
  process.stdout.write(`${formatPlaneWebhookLogLine(tail)}\n`);
}
