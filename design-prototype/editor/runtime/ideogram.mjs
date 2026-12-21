import { setTimeout as sleep } from "node:timers/promises";
import { cardFileLimit, generationError } from "./card-generation.mjs";

const api = "https://api.ideogram.ai";
const generationId = /^[A-Za-z0-9_-]{1,200}$/;
const prompt = "Replace only selected upper-body clothing inside the mask with realistic festive red and cream knit winter sweaters. Preserve original trousers, jeans, skirts, shorts, dresses below the waist, and shoes exactly. " +
  "Work garment by garment, preserving necklines, collars, cuffs, seams, folds and clothing silhouettes. " +
  "Use coherent knit patterns across selected upper-body fabric, including sleeves. " +
  "Keep every person's face, hair, exposed skin, hands, shoes, jewelry, phone, bags, badges, body proportions, pose, " +
  "and original framing intact. Preserve every person, up to seven, and the rest of the photo without shifting or recropping.";

async function downloadImage(request, url, signal) {
  const parsed = new URL(url);
  if (parsed.origin !== "https://ideogram.ai" || !parsed.pathname.startsWith("/api/images/ephemeral/"))
    throw generationError("invalid_result", "spent");
  const response = await request(parsed, { signal, redirect: "error" });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > cardFileLimit) {
    await response.body?.cancel();
    throw generationError("invalid_result", "spent");
  }
  const parts = [];
  let length = 0;
  for await (const part of response.body) {
    length += part.byteLength;
    if (length > cardFileLimit) throw generationError("invalid_result", "spent");
    parts.push(Buffer.from(part));
  }
  return Buffer.concat(parts, length);
}

export function createIdeogramRenderer(key, request = fetch) {
  if (!key?.trim()) throw Error("Нужен ключ Ideogram");
  const headers = { "Api-Key": key.trim() };
  return async (source, { providerId, record, signal }) => {
    const deadline = AbortSignal.timeout(5 * 60 * 1000);
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const call = (path, params) => request(api + path, { ...params, headers, redirect: "error",
      signal: AbortSignal.any([stop, AbortSignal.timeout(20000)]) });
    if (!providerId) {
      if (!source?.mask) throw generationError("provider_rejected");
      const body = new FormData();
      body.set("image", new Blob([source.photo], { type: "image/png" }), "photo.png");
      body.set("mask", new Blob([source.mask], { type: "image/png" }), "mask.png");
      body.set("prompt", prompt);
      body.set("quality", "medium");
      body.set("num_images", "1");
      body.set("async", "true");
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await call("/v2/image/precise-edit/ideogram-4-6", { method: "POST", body });
        if (response.ok) {
          const value = await response.json();
          providerId = value.generation_id;
          if (typeof providerId !== "string" || !generationId.test(providerId)) break;
          await record(providerId);
          break;
        }
        await response.body?.cancel();
        if (response.status === 402) throw generationError("insufficient_funds");
        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("retry-after"));
          if (attempt === 2 || retryAfter > 30) throw generationError("provider_busy");
          await sleep(1000 * (retryAfter || 4 * (attempt + 1)), undefined, { signal: stop });
          continue;
        }
        if ([400, 401, 403, 404, 413, 422].includes(response.status)) throw generationError("provider_rejected");
        // The provider may have accepted the image. Never repeat an ambiguous POST.
        throw generationError("provider_timeout", "uncertain");
      }
    }
    if (typeof providerId !== "string" || !generationId.test(providerId))
      throw generationError("provider_timeout", "uncertain");
    let response;
    while (!stop.aborted) {
      const status = await call("/v2/generations/" + providerId).catch(() => null);
      if (status?.ok) {
        response = await status.json();
        if (response.status === "completed" || response.status === "failed") break;
      } else {
        await status?.body?.cancel();
      }
      const retryAfter = Number(status?.headers.get("retry-after"));
      await sleep(1000 * Math.max(3, retryAfter || 0), undefined, { signal: stop });
    }
    if (response?.status === "failed") {
      const rejected = ["content_policy_violation", "content_policy_rejected"].includes(response.failure_reason);
      throw generationError(rejected ? "unsafe_image" : "provider_rejected", rejected ? "none" : "uncertain");
    }
    if (response?.status !== "completed") throw generationError("provider_timeout", "uncertain");
    const image = response.data?.[0];
    if (image?.is_image_safe === false) throw generationError("unsafe_image", "spent");
    if (!image?.url) throw generationError("invalid_result", "spent");
    try {
      return await downloadImage(request, image.url, AbortSignal.any([stop, AbortSignal.timeout(20000)]));
    } catch {
      throw generationError("invalid_result", "spent");
    }
  };
}
