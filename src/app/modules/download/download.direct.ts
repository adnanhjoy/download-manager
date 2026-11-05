import { open } from "fs/promises";
import path from "path";
import httpStatus from "http-status";
import { Agent, fetch as undiciFetch } from "undici";
import ApiError from "../../../errors/ApiError.js";
import { guardedLookup } from "./download.guard.js";
import { assertPublicUrl, sanitizeFilename } from "./download.utils.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";
const MAX_REDIRECTS = 5;
const MIN_SEGMENT_SIZE = 1024 * 1024;
const MAX_SEGMENT_RETRIES = 6;
const STALL_TIMEOUT = 20000;
const MAX_SNIFF_BYTES = 5 * 1024 * 1024;

const guardedAgent = new Agent({ connect: { lookup: guardedLookup } });

export interface DirectProbe {
  finalUrl: string;
  size: number | null;
  resumable: boolean;
  filename: string;
  mimeType: string;
}

export interface Segment {
  start: number;
  end: number; // inclusive
  downloaded: number;
  active: boolean;
}

export interface DirectState {
  segments: Segment[];
  downloadedBytes: number;
}

// fetch() with redirects followed manually so every hop passes the SSRF check
export const safeFetch = async (
  url: string,
  init: RequestInit = {},
): Promise<Response> => {
  let current = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current);
    const response = (await undiciFetch(current, {
      ...(init as object),
      dispatcher: guardedAgent,
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT, ...(init.headers || {}) },
    } as any)) as unknown as Response;

    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      response.body?.cancel().catch(() => {});
      current = new URL(location, current).toString();
      continue;
    }

    Object.defineProperty(response, "finalUrl", { value: current });
    return response;
  }

  throw new ApiError(httpStatus.BAD_REQUEST, "Too many redirects.");
};

const getFinalUrl = (response: Response) =>
  (response as Response & { finalUrl?: string }).finalUrl || response.url;

const parseFilename = (disposition: string | null, url: string) => {
  if (disposition) {
    const encoded = disposition.match(/filename\*\s*=\s*[^']*''([^;]+)/i);
    if (encoded) {
      try {
        return decodeURIComponent(encoded[1].trim());
      } catch {}
    }
    const plain = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
    if (plain) return plain[1].trim();
  }

  try {
    const base = path.basename(new URL(url).pathname);
    if (base) return decodeURIComponent(base);
  } catch {}

  return "download";
};

const MEDIA_PAGE_TYPES = [
  "text/html",
  "application/xhtml",
  "mpegurl",
  "dash+xml",
];

export const isDirectFileType = (mimeType: string) =>
  !!mimeType && !MEDIA_PAGE_TYPES.some((type) => mimeType.includes(type));

export const probeDirect = async (url: string): Promise<DirectProbe> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await safeFetch(url, {
      headers: { Range: "bytes=0-0" },
      signal: controller.signal,
    });
    response.body?.cancel().catch(() => {});

    if (!response.ok) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        `Server responded with HTTP ${response.status}.`,
      );
    }

    const contentRange = response.headers.get("content-range");
    const rangeTotal = contentRange?.match(/\/(\d+)$/)?.[1];
    const contentLength = Number(response.headers.get("content-length") || 0);
    const resumable = response.status === 206 && !!rangeTotal;
    const size = resumable
      ? Number(rangeTotal)
      : contentLength > 0
        ? contentLength
        : null;
    const finalUrl = getFinalUrl(response);

    return {
      finalUrl,
      size,
      resumable,
      filename: sanitizeFilename(
        parseFilename(response.headers.get("content-disposition"), finalUrl),
        "download",
      ),
      mimeType: (response.headers.get("content-type") || "")
        .split(";")[0]
        .trim()
        .toLowerCase(),
    };
  } finally {
    clearTimeout(timer);
  }
};

export const createSegments = (size: number | null, connections: number) => {
  if (!size) return [];
  const count = Math.max(
    1,
    Math.min(connections, Math.floor(size / MIN_SEGMENT_SIZE)),
  );
  const segmentSize = Math.ceil(size / count);

  return Array.from({ length: count }, (_, i) => ({
    start: i * segmentSize,
    end: Math.min(size, (i + 1) * segmentSize) - 1,
    downloaded: 0,
    active: false,
  })).filter((segment) => segment.start <= segment.end);
};

const remaining = (segment: Segment) =>
  segment.end - segment.start + 1 - segment.downloaded;

const stealWork = (state: DirectState): Segment | null => {
  const candidates = state.segments.filter(
    (segment) => segment.active && remaining(segment) > MIN_SEGMENT_SIZE * 2,
  );
  if (candidates.length === 0) return null;

  const victim = candidates.reduce((a, b) => (remaining(a) > remaining(b) ? a : b));
  const position = victim.start + victim.downloaded;
  const middle = position + Math.floor(remaining(victim) / 2);
  const stolen: Segment = {
    start: middle,
    end: victim.end,
    downloaded: 0,
    active: false,
  };

  victim.end = middle - 1;
  state.segments.push(stolen);
  return stolen;
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });

export const downloadDirect = async (options: {
  url: string;
  filePath: string;
  size: number | null;
  resumable: boolean;
  connections: number;
  maxBytes: number;
  state: DirectState;
  signal: AbortSignal;
  onProgress: () => void;
}) => {
  const { url, filePath, size, resumable, connections, state, signal } = options;

  if (!resumable || !size) {
    await downloadSingle(options);
    return;
  }

  if (state.segments.length === 0) {
    state.segments = createSegments(size, connections);
  }

  const handle = await open(filePath, state.downloadedBytes > 0 ? "r+" : "w");
  try {
    if (state.downloadedBytes === 0) await handle.truncate(size);

    const downloadSegment = async (segment: Segment) => {
      segment.active = true;
      let attempt = 0;

      try {
        while (remaining(segment) > 0 && !signal.aborted) {
          const from = segment.start + segment.downloaded;
          const controller = new AbortController();
          const abort = () => controller.abort();
          signal.addEventListener("abort", abort);
          let stallTimer = setTimeout(abort, STALL_TIMEOUT);
          const resetStall = () => {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(abort, STALL_TIMEOUT);
          };

          try {
            const response = await safeFetch(url, {
              headers: { Range: `bytes=${from}-${segment.end}` },
              signal: controller.signal,
            });
            if (response.status !== 206 || !response.body) {
              throw new Error(`Unexpected HTTP ${response.status}`);
            }

            for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
              const left = remaining(segment);
              if (left <= 0) break;

              resetStall();
              const slice = chunk.length > left ? chunk.subarray(0, left) : chunk;
              await handle.write(
                slice,
                0,
                slice.length,
                segment.start + segment.downloaded,
              );
              segment.downloaded += slice.length;
              state.downloadedBytes += slice.length;
              attempt = 0;
              options.onProgress();

              // The segment may have shrunk because another connection stole its tail
              if (remaining(segment) <= 0) break;
            }
            controller.abort();
          } catch (error) {
            if (signal.aborted) return;
            if (++attempt > MAX_SEGMENT_RETRIES) throw error;
            await sleep(Math.min(1000 * 2 ** attempt, 15000), signal);
          } finally {
            clearTimeout(stallTimer);
            signal.removeEventListener("abort", abort);
          }
        }
      } finally {
        segment.active = false;
      }
    };

    // downloadSegment marks its segment active synchronously, so workers never pick the same one
    const worker = async () => {
      while (!signal.aborted) {
        const segment =
          state.segments.find((s) => !s.active && remaining(s) > 0) ||
          stealWork(state);
        if (!segment) return;
        await downloadSegment(segment);
      }
    };

    // allSettled keeps the file handle open until every connection has stopped writing
    const results = await Promise.allSettled(
      Array.from({ length: Math.max(1, connections) }, () => worker()),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure && !signal.aborted) throw failure.reason;
  } finally {
    await handle.close();
  }

  if (signal.aborted) return;
  if (state.downloadedBytes < size) {
    throw new Error("Download incomplete — some segments failed.");
  }
};

const downloadSingle = async (options: {
  url: string;
  filePath: string;
  maxBytes: number;
  state: DirectState;
  signal: AbortSignal;
  onProgress: () => void;
}) => {
  const { url, filePath, state, signal, maxBytes } = options;
  state.downloadedBytes = 0;

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort);
  let stallTimer = setTimeout(abort, STALL_TIMEOUT);

  const response = await safeFetch(url, { signal: controller.signal });
  if (!response.ok || !response.body) {
    throw new Error(`Server responded with HTTP ${response.status}.`);
  }

  const handle = await open(filePath, "w");
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(abort, STALL_TIMEOUT);
      if (state.downloadedBytes + chunk.length > maxBytes) {
        throw new ApiError(httpStatus.BAD_REQUEST, "File is larger than the server's maximum allowed size.");
      }
      await handle.write(chunk);
      state.downloadedBytes += chunk.length;
      options.onProgress();
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    clearTimeout(stallTimer);
    signal.removeEventListener("abort", abort);
    await handle.close();
  }
};

export const sniffMediaUrls = async (pageUrl: string): Promise<string[]> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await safeFetch(pageUrl, { signal: controller.signal });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !contentType.includes("html")) return [];

    let html = "";
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      html += Buffer.from(chunk).toString("utf8");
      if (html.length >= MAX_SNIFF_BYTES) {
        controller.abort();
        break;
      }
    }
    const base = getFinalUrl(response);
    const found = new Set<string>();
    const add = (raw: string) => {
      try {
        const cleaned = raw.replace(/\\\//g, "/").replace(/&amp;/g, "&");
        const resolved = new URL(cleaned, base);
        if (resolved.protocol === "http:" || resolved.protocol === "https:") {
          found.add(resolved.toString());
        }
      } catch {}
    };

    const patterns = [
      /<meta[^>]+property=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video(?::secure_url|:url)?["']/gi,
      /<(?:video|source)[^>]+src=["']([^"']+)["']/gi,
      /["'](https?:(?:\\?\/){2}[^"'\s]+?\.(?:m3u8|mp4|webm|mov|mkv|mpd)(?:\?[^"'\s]*)?)["']/gi,
    ];

    for (const pattern of patterns) {
      for (const match of html.matchAll(pattern)) add(match[1]);
    }

    return [...found].slice(0, 10);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
};
