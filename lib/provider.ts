import { Problem } from "./types";

// Do not send credentials to redirects or expose raw provider messages.
export async function provider(
  name: "Oura" | "Hevy",
  url: URL | string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(25000);
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      headers: {
        "User-Agent": "Baseline/1.0",
        Accept: "application/json",
        ...init.headers,
      },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.status === 429)
      throw new Problem(
        name + " is limiting requests. Wait a few minutes before trying again.",
        429,
      );
    if ([401, 403, 400].includes(response.status))
      throw new Problem(
        name === "Hevy"
          ? "Hevy rejected the request. Check your personal API key and Pro access."
          : "Oura rejected the request. Check your membership and reconnect with Daily and Stress enabled.",
        403,
      );
    if (!response.ok)
      throw new Problem(
        name + " could not complete the request. Try again later.",
        502,
      );
    return await response.json();
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(
      "Couldn’t reach " + name + ". Try again in a moment.",
      502,
    );
  }
}
