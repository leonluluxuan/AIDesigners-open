import { checkDesignInput } from "./ecommerce.js";
export * from "./ecommerce.js";
import { operationRequest, type Operation } from "./operations.js";
export { operations, type Operation } from "./operations.js";
import type { AccountSummary, ImageGenerateInput } from "@aidesigner/workflow-types";

export type ClientOptions = {
  baseUrl?: string;
  apiKey?: string;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
  downloadTimeoutMs?: number;
};

type TransferOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type RequestOptions = TransferOptions & {
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string;
};

export class AIDesignerApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number,
    readonly idempotencyKey?: string,
  ) {
    super(message);
    this.name = "AIDesignerApiError";
  }
}

export type UploadInput = {
  filename: string;
  mimeType: string;
  declaredBytes: number;
} & (
  | { domain: "video"; projectId?: string; assetType?: string; variantSlot?: number }
  | { domain: "ecommerce" }
);

export type UploadIntent = {
  assetId: string;
  expiresAt: string;
} & (
  | { status?: "pending"; uploadUrl: string; uploadHeaders: Record<string, string>; uploadUrlExpiresInSeconds: number; uploadUrlExpiresAt?: string }
  | { status: "uploaded" | "verified" }
);

function normalizedBaseUrl(value: string, apiKey: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("AIDESIGNER_BASE_URL must be an absolute URL.");
  }

  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const isLocalTest = url.protocol === "http:" && isLoopback && apiKey.startsWith("aid_test_");
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !isLocalTest)) {
    throw new Error("AIDESIGNER_BASE_URL must use HTTPS without credentials, query, or fragment. Loopback HTTP requires an aid_test_ key.");
  }
  return url.href.replace(/\/+$/, "");
}

export function resolveIdempotencyKey(value?: string) {
  if (value === undefined) return crypto.randomUUID();
  const key = value.trim();
  if (!/^[\x21-\x7e]{8,200}$/.test(key)) {
    throw new Error("The idempotency key must be 8 to 200 printable, non-space ASCII characters.");
  }
  return key;
}

function deadline(timeoutMs: number, caller?: AbortSignal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!caller) return timeout;
  if (caller.aborted) return caller;
  const composed = new AbortController();
  caller.addEventListener("abort", () => composed.abort(caller.reason), { once: true, signal: timeout });
  timeout.addEventListener("abort", () => composed.abort(timeout.reason), { once: true });
  return composed.signal;
}

function transportError(signal: AbortSignal, caller?: AbortSignal, key?: string) {
  if (caller?.aborted) return new AIDesignerApiError("AIDESIGNER_ABORTED", "AIDesigner request was cancelled.", 0, undefined, key);
  if (signal.aborted) return new AIDesignerApiError("AIDESIGNER_TIMEOUT", "AIDesigner request timed out.", 0, undefined, key);
  return new AIDesignerApiError("AIDESIGNER_NETWORK_ERROR", "Could not connect to AIDesigner or read its response.", 0, undefined, key);
}

function retryAfterSeconds(response: Response) {
  const value = response.headers.get("retry-after");
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : undefined;
}

function timeoutSetting(value: number | string, name: string) {
  const milliseconds = Number(value);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 1 || milliseconds > 2_147_483_647) {
    throw new Error(`${name} must be a positive timeout in milliseconds.`);
  }
  return milliseconds;
}

export class AIDesignerClient {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetcher: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly downloadTimeoutMs: number;

  constructor(options: ClientOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.AIDESIGNER_API_KEY ?? "";
    if (!this.apiKey) throw new Error("AIDESIGNER_API_KEY is required.");
    this.baseUrl = normalizedBaseUrl(options.baseUrl ?? process.env.AIDESIGNER_BASE_URL ?? "https://aidesigners.art", this.apiKey);
    this.fetcher = options.fetch ?? fetch;
    this.requestTimeoutMs = timeoutSetting(options.requestTimeoutMs ?? process.env.AIDESIGNER_REQUEST_TIMEOUT_MS ?? 30_000, "Request timeout");
    this.downloadTimeoutMs = timeoutSetting(options.downloadTimeoutMs ?? process.env.AIDESIGNER_DOWNLOAD_TIMEOUT_MS ?? 120_000, "Download timeout");
  }

  private async fetchAgent(path: string, init: RequestInit, signal: AbortSignal, caller?: AbortSignal, key?: string) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.apiKey}`);
    try {
      return await this.fetcher(`${this.baseUrl}/api/agent/v1/${path.replace(/^\/+/, "")}`, {
        ...init, headers, signal, redirect: "error", cache: "no-store",
      });
    } catch {
      throw transportError(signal, caller, key);
    }
  }

  private async json(response: Response, signal: AbortSignal, caller?: AbortSignal, key?: string) {
    try {
      return await response.json() as { error?: { code?: string; message?: string } } | null;
    } catch (error) {
      if (signal.aborted || !(error instanceof SyntaxError)) throw transportError(signal, caller, key);
      if (!response.ok) return null;
      throw new AIDesignerApiError("AIDESIGNER_INVALID_RESPONSE", "AIDesigner returned invalid JSON.", response.status, undefined, key);
    }
  }

  async request<T = unknown>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const headers = new Headers(options.headers);
    headers.set("Accept", "application/json");
    const requestedKey = options.idempotencyKey ?? headers.get("idempotency-key") ?? undefined;
    const key = requestedKey === undefined ? undefined : resolveIdempotencyKey(requestedKey);
    if (key) headers.set("Idempotency-Key", key);
    let body: BodyInit | undefined;
    if (options.body instanceof FormData || options.body instanceof Blob || typeof options.body === "string") {
      body = options.body;
    } else if (options.body !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(options.body);
    }
    const signal = deadline(timeoutSetting(options.timeoutMs ?? this.requestTimeoutMs, "Request timeout"), options.signal);
    const response = await this.fetchAgent(path, { method, headers, body }, signal, options.signal, key);
    if (response.status === 204 || response.status === 205) return null as T;
    const payload = await this.json(response, signal, options.signal, key);
    if (!response.ok) {
      throw new AIDesignerApiError(
        payload?.error?.code ?? "AIDESIGNER_REQUEST_FAILED",
        payload?.error?.message ?? `AIDesigner returned HTTP ${response.status}.`,
        response.status,
        retryAfterSeconds(response),
        key,
      );
    }
    return payload as T;
  }

  workflow(name: Operation, input: Record<string, unknown> = {}, key?: string) {
    const { method, path, body } = operationRequest(name, input);
    if (method === "GET") return this.request(method, path);
    const idempotencyKey = resolveIdempotencyKey(key ?? (typeof input.idempotencyKey === "string" ? input.idempotencyKey : undefined));
    return this.request(method, path, { body, idempotencyKey });
  }

  account() { return this.request<AccountSummary>("GET", "account"); }
  generateImage(input: ImageGenerateInput, idempotencyKey: string = crypto.randomUUID()) {
    return this.request("POST", "images/generate", { body: input, idempotencyKey });
  }
  imageStatus(taskId: string) { return this.request("GET", `images/${encodeURIComponent(taskId)}`); }
  listVideoProjects() { return this.request("GET", "video/projects"); }
  createVideoProject(input: unknown, idempotencyKey: string = crypto.randomUUID()) {
    return this.request("POST", "video/projects", { body: input, idempotencyKey });
  }
  getVideoProject(projectId: string) { return this.request("GET", `video/projects/${encodeURIComponent(projectId)}`); }
  listEcommerceProjects() { return this.request("GET", "ecommerce/projects"); }
  async createEcommerceProject(input: unknown, idempotencyKey: string = crypto.randomUUID()) {
    if (input && typeof input === "object" && ("planningMode" in input || "design" in input || "designPlan" in input)) {
      checkDesignInput(input, await this.request("GET","capabilities"));
    }
    return this.request("POST", "ecommerce/projects", { body: input, idempotencyKey });
  }
  getEcommerceProject(projectId: string) { return this.request("GET", `ecommerce/projects/${encodeURIComponent(projectId)}`); }

  initUpload(input: UploadInput, idempotencyKey: string = crypto.randomUUID()) {
    const { domain, filename, mimeType, declaredBytes } = input;
    const body = domain === "video"
      ? { filename, mimeType, declaredBytes, projectId: input.projectId, assetType: input.assetType, variantSlot: input.variantSlot }
      : { filename, contentType: mimeType, bytes: declaredBytes };
    return this.request<UploadIntent>("POST", `${domain}/assets/uploads`, { body, idempotencyKey });
  }

  completeUpload(domain: UploadInput["domain"], assetId: string, idempotencyKey: string = crypto.randomUUID()) {
    return this.request("POST", `${domain}/assets/${encodeURIComponent(assetId)}/complete`, { body: {}, idempotencyKey });
  }

  uploadImageReference(file: Blob, filename: string) {
    if (!file.size || file.size > 20 * 1024 * 1024) throw new Error("Reference image must be 1 byte to 20 MiB.");
    const body = new FormData();
    body.append("file", file, filename);
    return this.request("POST", "assets/images", { body });
  }

  async downloadImage(taskId: string, index = 0, options: TransferOptions = {}) {
    const signal = deadline(timeoutSetting(options.timeoutMs ?? this.downloadTimeoutMs, "Download timeout"), options.signal);
    const path = `images/${encodeURIComponent(taskId)}/download?${new URLSearchParams({ index: String(index) })}`;
    const response = await this.fetchAgent(path, { method: "GET" }, signal, options.signal);
    if (!response.ok) {
      const payload = await this.json(response, signal, options.signal);
      throw new AIDesignerApiError(payload?.error?.code ?? "IMAGE_DOWNLOAD_FAILED", payload?.error?.message ?? "Image download failed.", response.status, retryAfterSeconds(response));
    }
    return response;
  }
}
