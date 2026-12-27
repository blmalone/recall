import { Effect } from "effect";
import type { NextRequest } from "next/server";
import { identity } from "../../../../lib/auth";
import { habitKitShortcut } from "../../../../lib/habitkit-sync";

export async function GET(req: NextRequest) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const user = await Effect.runPromise(identity(req));
    if (!user) return new Response(null, { status: 401, headers });
    const file = habitKitShortcut();
    if (!file) return new Response(null, { status: 404, headers });
    headers.set("Content-Type", "application/octet-stream");
    headers.set(
      "Content-Disposition",
      'attachment; filename="Sync HabitKit.shortcut"',
    );
    return new Response(file, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
