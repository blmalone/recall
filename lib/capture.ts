// Only a public share URL may be fetched. Never pass a private URL to generation.
export function captureInput(value: string) {
  const text = value.trim();
  const shared =
    /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/share\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?(?:[?#]\S*)?$/i.exec(
      text,
    );
  if (shared)
    return {
      kind: "shared",
      text: "https://chatgpt.com/share/" + shared[1],
    } as const;
  const chat =
    /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/((?:g\/[\w-]+\/)?c\/[\w-]+)\/?(?:[?#]\S*)?$/i.exec(
      text,
    );
  if (chat)
    return { kind: "private", text: "https://chatgpt.com/" + chat[1] } as const;
  if (/^(?:\w+:\/\/|www\.|chatgpt\.com\/|chat\.openai\.com\/)\S+$/i.test(text))
    return { kind: "unsupported", text } as const;
  return { kind: "text", text } as const;
}
