import type { NextRequest } from "next/server";
import { trustedOrigin } from "../../../../lib/auth";
import { parseExport } from "../../../../lib/habitkit";
import {
  habitKitDelivery,
  receiveHabitKit,
} from "../../../../lib/habitkit-sync";
import { readText } from "../../../../lib/json";
import { Problem } from "../../../../lib/types";

const limit = 4_000_000;
const reply = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });

async function sync(req: NextRequest) {
  try {
    if (!trustedOrigin(req)?.startsWith("https://")) return reply("", 404);
    const delivery = habitKitDelivery(req.headers);
    const decision = await receiveHabitKit(delivery);
    if (req.method === "GET" || decision === "skip") return reply(decision);

    const type = req.headers
      .get("content-type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();
    if (
      type &&
      !["application/json", "application/octet-stream", "text/plain"].includes(
        type,
      )
    )
      return reply("Check HabitKit in Baseline.", 415);
    // Only the allowlisted fields from parseExport reach the database.
    const habits = parseExport(await readText(req, limit));
    if (Buffer.byteLength(JSON.stringify(habits)) > limit)
      throw new Problem("Backup too large.", 413);
    return reply(await receiveHabitKit(delivery, habits));
  } catch (error) {
    return reply(
      "Check HabitKit in Baseline.",
      error instanceof Problem ? error.status : 503,
    );
  }
}

export { sync as GET, sync as POST };
