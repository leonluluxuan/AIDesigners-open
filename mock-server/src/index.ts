import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const port = Number(process.env.PORT ?? 4317);
const uploadTtlMs = Number(process.env.MOCK_UPLOAD_TTL_MS ?? 900_000);
const version = "aidesigner-workflow/v1";
const jobIds = new Map<string, number>();
const projects = new Map<string, { id: string; domain: string }>();
const uploads = new Map<string, {
  domain: string; contentType: string; bytes: number; expiresAt: string;
  signUntil: number; token: string; stored: boolean; verified: boolean;
}>();
const writes = new Map<string, { input: string; status: number; data: unknown }>();
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCioAAAAASUVORK5CYII=", "base64");
let credits = 100;

class MockError extends Error {
  constructor(readonly status: number, readonly code: string, message: string = code) { super(message); }
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-AIDesigner-Workflow-Version": version,
  });
  response.end(JSON.stringify(body));
}

async function readBytes(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.byteLength;
    if (total > limit) throw new MockError(413, "REQUEST_TOO_LARGE");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

async function readJson(request: IncomingMessage) {
  if (!request.headers["content-type"]?.toLowerCase().includes("application/json")) {
    throw new MockError(415, "JSON_REQUIRED");
  }
  const input = (await readBytes(request, 1024 * 1024)).toString("utf8");
  try {
    const body = JSON.parse(input) as Record<string, unknown>;
    if (body && typeof body === "object" && !Array.isArray(body)) return { input, body };
  } catch { /* Return the same public error for malformed JSON and non-objects. */ }
  throw new MockError(400, "INVALID_JSON");
}

function signedIntent(id: string, upload: NonNullable<ReturnType<typeof uploads.get>>, origin: string) {
  if (Date.parse(upload.expiresAt) <= Date.now()) throw new MockError(410, "UPLOAD_EXPIRED");
  if (upload.stored) return { assetId: id, expiresAt: upload.expiresAt, status: upload.verified ? "verified" : "uploaded" };

  if (Date.now() >= upload.signUntil) {
    upload.signUntil = Math.min(Date.now() + uploadTtlMs, Date.parse(upload.expiresAt));
    upload.token = crypto.randomUUID();
  }
  return {
    assetId: id,
    uploadUrl: `${origin}/__mock/uploads/${id}?token=${upload.token}`,
    uploadHeaders: { "Content-Type": upload.contentType, "If-None-Match": "*" },
    uploadUrlExpiresInSeconds: Math.ceil((upload.signUntil - Date.now()) / 1000),
    uploadUrlExpiresAt: new Date(upload.signUntil).toISOString(),
    expiresAt: upload.expiresAt,
  };
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const origin = `http://127.0.0.1:${request.socket.localPort}`;
  const url = new URL(request.url ?? "/", origin);
  const { pathname: path } = url;
  const method = request.method;
  const direct = /^\/__mock\/uploads\/([\w-]+)$/.exec(path);
  if (method === "PUT" && direct) {
    const upload = uploads.get(direct[1]!);
    if (!upload || upload.token !== url.searchParams.get("token") || upload.signUntil <= Date.now()) {
      throw new MockError(403, "UPLOAD_SIGNATURE_EXPIRED");
    }
    if (request.headers["if-none-match"] !== "*" || upload.stored) throw new MockError(412, "UPLOAD_PRECONDITION_FAILED");
    if (request.headers["content-type"] !== upload.contentType || (await readBytes(request, upload.bytes)).byteLength !== upload.bytes) {
      throw new MockError(422, "UPLOAD_INVALID");
    }
    upload.stored = true;
    response.writeHead(200).end();
    return;
  }

  const prefix = "/api/agent/v1/";
  if (!path.startsWith(prefix)) throw new MockError(404, "AGENT_ROUTE_NOT_FOUND");
  if (!/^Bearer aid_test_\S+$/.test(request.headers.authorization ?? "")) {
    throw new MockError(401, "AGENT_AUTH_REQUIRED", "An aid_test_ key is required for the local mock.");
  }

  const route = path.slice(prefix.length);
  if (method === "GET" && route === "capabilities") {
    return json(response,200,{ecommerce:{planning:{version:1,defaultMode:"manual",planCredits:3,
      requiredAi:["a_plus"], optionalAi:["product_set","single","marketing"], modes:["manual","external","ai"]}}});
  }
  if (method === "GET" && route === "account") {
    return json(response, 200, { accountId: "mock-account", workflowVersion: version, membership: { credits: { total: credits }, capabilities: { supportsBatch: true } } });
  }

  const task = /^images\/([\w-]+)(\/download)?$/.exec(route);
  if (method === "GET" && task) {
    const id = task[1]!;
    const polls = jobIds.get(id);
    if (polls === undefined) throw new MockError(404, "TASK_NOT_FOUND");
    if (task[2]) {
      if (url.searchParams.get("index") !== "0") throw new MockError(404, "IMAGE_NOT_FOUND");
      if (polls < 2) throw new MockError(409, "IMAGE_NOT_READY");
      response.writeHead(200, { "Content-Type": "image/png", "Content-Length": image.byteLength }).end(image);
      return;
    }
    jobIds.set(id, polls + 1);
    return json(response, 200, polls >= 1
      ? { taskId: id, status: "completed", progress: 100, imageUrls: [`${origin}/${prefix}images/${id}/download?index=0`] }
      : { taskId: id, status: "processing", progress: 50, imageUrls: [] });
  }

  const project = /^(video|ecommerce)\/projects(?:\/([\w-]+))?$/.exec(route);
  if (method === "GET" && project) {
    const [ , domain, id ] = project;
    if (!id) return json(response, 200, { projects: [...projects.values()].filter((value) => value.domain === domain) });
    const value = projects.get(id);
    if (!value || value.domain !== domain) throw new MockError(404, "PROJECT_NOT_FOUND");
    return json(response, 200, { project: value, jobs: [] });
  }

  const init = /^(video|ecommerce)\/assets\/uploads$/.exec(route);
  const complete = /^(video|ecommerce)\/assets\/([\w-]+)\/complete$/.exec(route);
  const isProjectCreate = project && !project[2];
  if (method !== "POST" || (!init && !complete && !isProjectCreate && route !== "images/generate")) {
    throw new MockError(404, "AGENT_ROUTE_NOT_FOUND", "Agent API route was not found.");
  }

  const { input, body } = await readJson(request);
  const key = request.headers["idempotency-key"];
  if (key !== undefined && (typeof key !== "string" || key.length < 8 || key.length > 200)) {
    throw new MockError(400, "INVALID_IDEMPOTENCY_KEY");
  }
  const writeKey = typeof key === "string" ? `${route}\n${key}` : undefined;
  const previous = writeKey ? writes.get(writeKey) : undefined;
  if (previous) {
    if (previous.input !== input) throw new MockError(409, "IDEMPOTENCY_KEY_REUSED");
    if (init) {
      const id = previous.data as string;
      const intent = signedIntent(id, uploads.get(id)!, origin);
      return json(response, "status" in intent ? 200 : 201, intent);
    }
    return json(response, previous.status, previous.data);
  }

  function write(status: number, data: unknown) {
    if (writeKey) writes.set(writeKey, { input, status, data });
    return json(response, status, data);
  }

  if (complete) {
    const id = complete[2]!;
    const asset = uploads.get(id);
    if (!asset || asset.domain !== complete[1]) throw new MockError(404, "ASSET_NOT_FOUND");
    if (Date.parse(asset.expiresAt) <= Date.now()) throw new MockError(410, "UPLOAD_EXPIRED");
    if (!asset.stored) throw new MockError(409, `${asset.domain.toUpperCase()}_UPLOAD_NOT_FOUND`);
    asset.verified = true;
    return json(response, 200, { asset: { id, status: "verified", bytes: asset.bytes, expiresAt: asset.expiresAt } });
  }

  if (init) {
    const domain = init[1]!;
    const contentType = domain === "video" ? body.mimeType : body.contentType;
    const bytes = domain === "video" ? body.declaredBytes : body.bytes;
    if (typeof body.filename !== "string" || typeof contentType !== "string" || typeof bytes !== "number" ||
        !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 100 * 1024 * 1024) {
      throw new MockError(400, "INVALID_UPLOAD");
    }
    const id = crypto.randomUUID();
    const asset = { domain, contentType, bytes, expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      signUntil: 0, token: "", stored: false, verified: false };
    uploads.set(id, asset);
    if (writeKey) writes.set(writeKey, { input, status: 201, data: id });
    return json(response, 201, signedIntent(id, asset, origin));
  }

  if (isProjectCreate) {
    const value = { ...(project[1]==="ecommerce" ? {planningMode:body.planningMode ?? (body.workflow==="a_plus"?"ai":"manual"),design:body.design,designPlan:body.designPlan}:{}), id: crypto.randomUUID(), domain: project[1]! };
    projects.set(value.id, value);
    return write(201, { project: value });
  }

  const count = body.count ?? 1;
  if (typeof body.prompt !== "string" || !body.prompt.trim() ||
      typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 8) {
    throw new MockError(400, "INVALID_IMAGE_REQUEST");
  }
  if (credits < count) throw new MockError(402, "INSUFFICIENT_CREDITS");
  const taskIds = Array.from({ length: count }, () => crypto.randomUUID());
  for (const id of taskIds) jobIds.set(id, 0);
  credits -= count;
  return write(202, { taskIds, status: "submitted", creditsCharged: count, remainingCredits: credits });
}

const server = createServer((request, response) => {
  void handle(request, response).catch((error: unknown) => {
    if (response.headersSent) return response.destroy();
    const failure = error instanceof MockError ? error : new MockError(500, "MOCK_SERVER_ERROR");
    return json(response, failure.status, { error: { code: failure.code, message: failure.message } });
  });
});
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address === "object") process.stdout.write(`AIDesigner mock server listening on http://127.0.0.1:${address.port}\n`);
});
