import { readStravaExport } from "../lib/strava-file";
import { Problem } from "../lib/types";

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    self.postMessage(await readStravaExport(data));
  } catch (e) {
    self.postMessage({
      error:
        e instanceof Problem
          ? e.message
          : "Couldn’t read this export. Try activities.csv.",
    });
  }
};
