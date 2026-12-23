import { parseOuraFile } from "../lib/archive";
import { Problem } from "../lib/types";

self.onmessage = async (event: MessageEvent<{ file: File; zone: string }>) => {
  try {
    self.postMessage(await parseOuraFile(event.data.file, event.data.zone));
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Problem
          ? error.message
          : "Unable to read this Oura file. Try an unmodified export.",
    });
  }
};
