const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024;

export async function fetchRemoteImage(name: string, url: string): Promise<Uint8Array> {
  let current = url;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    let response: Response | undefined;
    try {
      response = await fetch(current, { redirect: "manual" });
    } catch (error) {
      const { origin } = new URL(current);
      const detail = error instanceof Error ? error.message : "network error";
      throw new Error(`remote image "${name}" could not be fetched from ${origin}: ${detail}`, {
        cause: error,
      });
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (location === null || redirects === 5) {
        throw new Error(
          `remote image "${name}" answered HTTP ${response.status} without a usable redirect`,
        );
      }
      const next = new URL(location, current);
      if (next.protocol !== "https:" && new URL(url).protocol === "https:") {
        throw new Error(`remote image "${name}" must be fetched over https`);
      }
      current = next.href;
      continue;
    }
    if (!response.ok) {
      throw new Error(
        `remote image "${name}" answered HTTP ${response.status}: check the declared images.remote URL`,
      );
    }
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > MAX_REMOTE_IMAGE_BYTES) {
      throw new Error(`remote image "${name}" is over the ${MAX_REMOTE_IMAGE_BYTES} byte limit`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0) {
      throw new Error(`remote image "${name}" answered with an empty body`);
    }
    if (bytes.length > MAX_REMOTE_IMAGE_BYTES) {
      throw new Error(`remote image "${name}" is over the ${MAX_REMOTE_IMAGE_BYTES} byte limit`);
    }
    return bytes;
  }
  throw new Error(`remote image "${name}" answered without a usable redirect`);
}
