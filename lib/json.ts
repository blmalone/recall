import { Problem } from "./types";
export async function readJSON(
  req: Request,
  limit: number,
  tooLarge = "Request too large.",
) {
  if (
    req.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    !req.body
  )
    throw new Problem("Send JSON.", 415);
  const text = await readText(req, limit, tooLarge);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Problem("Invalid request.");
  }
}

// Shortcuts may send a JSON file as binary. Bound the stream even when the
// client hasn't supplied Content-Length, before decoding or parsing the file.
export async function readText(
  req: Request,
  limit: number,
  tooLarge = "Request too large.",
) {
  if (!req.body) throw new Problem("Missing request body.");
  if (Number(req.headers.get("content-length")) > limit)
    throw new Problem(tooLarge, 413);
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Problem(tooLarge, 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
