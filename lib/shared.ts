import { Effect } from "effect";
import { Parser } from "htmlparser2";
import { Problem } from "./model";
import { captureInput } from "./capture";
export function shareURL(input: string) {
  const result = captureInput(input);
  if (result.kind !== "shared")
    throw new Problem(
      "Use a ChatGPT share link, or paste the private text instead.",
    );
  return result.text;
}
export function readHTML(html: string) {
  let title = "",
    depth = 0,
    blocked = 0,
    readTitle = false,
    answer = 0,
    root = 0,
    role = "",
    current = "";
  const messages: string[] = [];
  const parser = new Parser({
    onopentag(name, attrs) {
      depth++;
      if (
        !blocked &&
        ([
          "script",
          "style",
          "nav",
          "aside",
          "form",
          "button",
          "svg",
          "dialog",
          "template",
        ].includes(name) ||
          "inert" in attrs ||
          "hidden" in attrs ||
          attrs["aria-hidden"] === "true" ||
          attrs["data-turn-response"] === "analysis" ||
          attrs["data-message-author-role"] === "tool")
      )
        blocked = depth;
      if (blocked) return;
      if (name === "title") readTitle = true;
      if (
        !answer &&
        ("data-final-response" in attrs ||
          attrs["data-turn-response"] === "answer")
      )
        answer = depth;
      const author =
        attrs["data-message-author-role"] ??
        (attrs["data-user-message-bubble"] === "true"
          ? "user"
          : answer && "data-response-body" in attrs
            ? "assistant"
            : undefined);
      if (!root && (author === "assistant" || author === "user")) {
        root = depth;
        role = author;
        current = "";
      }
    },
    ontext(text) {
      if (blocked) return;
      if (readTitle) title += text;
      if (root) current += text;
    },
    onclosetag(name) {
      if (answer === depth) answer = 0;
      if (root === depth) {
        if (current.trim())
          messages.push(
            (role === "user" ? "User: " : "Assistant: ") + current.trim(),
          );
        root = 0;
      } else if (root && !blocked && ["p", "br", "li", "pre"].includes(name))
        current += "\n";
      if (name === "title") readTitle = false;
      if (blocked === depth) blocked = 0;
      depth--;
    },
  });
  parser.end(html);
  const text = messages.join("\n\n");
  if (!text)
    throw new Problem("No readable messages. Paste the conversation instead.");
  return {
    text,
    title: title.replace(/^ChatGPT\s*[-–—]\s*/, "").slice(0, 140),
  };
}
export function fetchShare(input: string) {
  const unavailable = () =>
    new Problem(
      "ChatGPT didn’t return a readable public conversation. Copy and paste the text instead.",
    );
  return Effect.tryPromise({
    try: async (signal) => {
      const url = shareURL(input);
      const response = await fetch(url, {
        redirect: "error",
        signal,
        cache: "no-store",
      });
      if (!response.ok || !response.body) throw Error();
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 4000000) {
          await reader.cancel();
          throw Error();
        }
        chunks.push(value);
      }
      return readHTML(Buffer.concat(chunks).toString());
    },
    catch: (error) => (error instanceof Problem ? error : unavailable()),
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catchTag("TimeoutError", () => Effect.fail(unavailable())),
  );
}
