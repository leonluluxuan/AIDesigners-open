import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AIDesignerClient } from "../packages/api-client/dist/index.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const run = promisify(execFile);
const key = "aid_test_conformance";
let mock;
let baseUrl;
let client;

function clientEnv(url = baseUrl, variables = {}) {
  return {
    AIDESIGNER_API_KEY: key,
    AIDESIGNER_BASE_URL: url,
    ...variables,
  };
}

function cli(args, variables) {
  return run(process.execPath, ["packages/cli/dist/index.js", ...args], {
    cwd: root, env: { ...process.env, ...clientEnv(baseUrl, variables) }, timeout: 7_000,
  });
}

async function localServer(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  });
  return `http://127.0.0.1:${server.address().port}`;
}

before(async () => {
  mock = spawn(process.execPath, ["mock-server/dist/index.js"], {
    cwd: root, env: { ...process.env, PORT: "0", MOCK_UPLOAD_TTL_MS: "700" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let diagnostics = "";
  mock.stderr.setEncoding("utf8").on("data", (chunk) => { diagnostics += chunk; });
  const lines = createInterface({ input: mock.stdout });
  try {
    baseUrl = await Promise.race([
      once(lines, "line").then(([line]) => line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]),
      once(mock, "close").then(([code]) => { throw new Error(`Mock exited with status ${code}\n${diagnostics}`); }),
    ]);
  } finally {
    lines.close();
  }
  assert.ok(baseUrl);
  client = new AIDesignerClient({ baseUrl, apiKey: key });
});

after(async () => {
  if (!mock || mock.exitCode !== null || mock.signalCode !== null) return;
  const exited = once(mock, "exit");
  mock.kill();
  await exited;
});

test("CLI and SDK replay one image submission, preserve JSON output and download it", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "aidesigner-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "result.png");
  const args = ["image", "generate", "--input", "examples/image-request.json"];
  const before = (await client.account()).membership.credits.total;
  const initial = await cli(args);
  const supplied = initial.stderr.match(/^Idempotency-Key: ([\w-]+)$/m)?.[1];
  assert.ok(supplied);
  const expected = JSON.parse(initial.stdout);
  const second = await cli([...args, "--idempotency", supplied]);
  assert.deepEqual(JSON.parse(second.stdout), expected);
  const sdkReplay = await client.generateImage(JSON.parse(await readFile(join(root, "examples/image-request.json"), "utf8")), supplied);
  assert.deepEqual(sdkReplay, expected);
  assert.equal((await client.account()).membership.credits.total, before - expected.creditsCharged);
  await assert.rejects(client.generateImage({ prompt: "Another test image" }, supplied), {
    code: "IDEMPOTENCY_KEY_REUSED", status: 409, idempotencyKey: supplied,
  });

  const [taskId] = expected.taskIds;
  assert.equal((await client.imageStatus(taskId)).status, "processing");
  assert.equal(JSON.parse((await cli(["image", "status", taskId])).stdout).status, "completed");
  const { bytes } = JSON.parse((await cli(["image", "download", taskId, "--output", output])).stdout);
  const png = await readFile(output);
  assert.equal(bytes, png.length);
  assert.equal(png.toString("ascii", 1, 4), "PNG");
});

test("unknown routes and malformed JSON never receive mock success responses", async () => {
  await assert.rejects(client.request("GET", "unknown/account"), { status: 404, code: "AGENT_ROUTE_NOT_FOUND" });
  await assert.rejects(client.request("POST", "unknown/images/generate", { body: { prompt: "sample" } }), {
    status: 404, code: "AGENT_ROUTE_NOT_FOUND",
  });
  await assert.rejects(client.request("POST", "images/generate", {
    body: "{", headers: { "Content-Type": "application/json" },
  }), { status: 400, code: "INVALID_JSON" });
});

test("an SDK retry recovers an accepted submission after losing the response", async (t) => {
  const operation = "fixture-lost-response";
  let accepted;
  const origin = await localServer(t, async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const result = await fetch(`${baseUrl}${req.url}`, {
        method: req.method, headers: req.headers, body: Buffer.concat(chunks),
      });
      accepted = await result.json();
    } finally {
      res.destroy();
    }
  });
  const testClient = new AIDesignerClient({ baseUrl: origin, apiKey: key });
  const input = { prompt: "Lost response fixture", count: 2 };
  const before = (await client.account()).membership.credits.total;
  await assert.rejects(testClient.generateImage(input, operation), {
    code: "AIDESIGNER_NETWORK_ERROR", idempotencyKey: operation,
  });
  assert.deepEqual(await client.generateImage(input, operation), accepted);
  assert.equal((await client.account()).membership.credits.total, before - input.count);
});

test("stdio MCP retries a generation and maps both upload domains to the hosted fields", async (t) => {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["packages/mcp-server/dist/index.js"],
    cwd: root, env: clientEnv(),
  });
  const mcp = new Client({ name: "aidesigner-conformance", version: "1.0.0" });
  t.after(() => mcp.close());
  await mcp.connect(transport);

  async function call(name, args) {
    const result = await mcp.callTool({ name, arguments: args });
    return { error: result.isError ?? false, data: JSON.parse(result.content[0].text) };
  }

  assert.ok((await mcp.listTools()).tools.some((tool) => tool.name === "asset_upload_init"));
  assert.equal((await call("account_get", {})).data.accountId, "mock-account");

  const request = { prompt: "One conformance image", idempotencyKey: "mcp-image-retry" };
  const first = await call("image_generate", request);
  assert.equal(first.error, false);
  assert.deepEqual(await call("image_generate", request), first);
  const conflict = await call("image_generate", { ...request, prompt: "Changed" });
  assert.equal(conflict.error, true);
  assert.equal(conflict.data.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(conflict.data.error.idempotencyKey, request.idempotencyKey);

  for (const domain of ["video", "ecommerce"]) {
    const args = { domain, filename: "fixture.png", mimeType: "image/png", declaredBytes: 4, idempotencyKey: `mcp-${domain}-upload` };
    const initial = await call("asset_upload_init", args);
    assert.equal(initial.error, false);
    const { assetId, uploadUrl, uploadUrlExpiresAt, expiresAt } = initial.data;
    assert.ok(Date.parse(uploadUrlExpiresAt) < Date.parse(expiresAt));
    const completion = { domain, assetId, idempotencyKey: `mcp-${domain}-complete` };
    assert.equal((await call("asset_upload_complete", completion)).error, true);
    await delay(Math.max(0, Date.parse(uploadUrlExpiresAt) - Date.now() + 20));
    assert.equal((await fetch(uploadUrl, { method: "PUT", headers: initial.data.uploadHeaders, body: "test" })).status, 403);

    const renewed = await call("asset_upload_init", args);
    assert.equal(renewed.data.assetId, assetId);
    assert.notEqual(renewed.data.uploadUrl, uploadUrl);
    assert.equal((await fetch(renewed.data.uploadUrl, { method: "PUT", headers: renewed.data.uploadHeaders, body: "test" })).status, 200);
    assert.equal((await call("asset_upload_init", args)).data.status, "uploaded");
    assert.equal((await call("asset_upload_complete", completion)).data.asset.status, "verified");
    assert.equal((await call("asset_upload_complete", completion)).data.asset.id, assetId);
    assert.equal((await call("asset_upload_init", args)).data.status, "verified");
  }
});

test("SDK rejects insecure base URLs and prevents redirects before sending another request", async (t) => {
  assert.throws(() => new AIDesignerClient({ baseUrl: "http://example.invalid", apiKey: key }), /must use HTTPS/);
  assert.throws(() => new AIDesignerClient({ baseUrl, apiKey: "aid_live_unit_test" }), /requires an aid_test_/);
  assert.throws(() => new AIDesignerClient({ baseUrl: "https://user:password@example.invalid", apiKey: key }), /without credentials/);

  let redirected = false;
  const target = await localServer(t, (_req, res) => { redirected = true; res.end("{}"); });
  const origin = await localServer(t, (_req, res) => { res.writeHead(302, { Location: target }).end(); });
  const testClient = new AIDesignerClient({ baseUrl: origin, apiKey: key });
  await assert.rejects(testClient.account(), { code: "AIDESIGNER_NETWORK_ERROR" });
  await assert.rejects(testClient.downloadImage("redirect"), { code: "AIDESIGNER_NETWORK_ERROR" });
  assert.equal(redirected, false);
});

test("SDK applies JSON read deadlines and exposes a recovery key and caller cancellation", async (t) => {
  const origin = await localServer(t, (_req, res) => {
    res.writeHead(202, { "Content-Type": "application/json" });
    res.write('{"taskIds":');
  });
  const testClient = new AIDesignerClient({ baseUrl: origin, apiKey: key, requestTimeoutMs: 160 });
  await assert.rejects(testClient.generateImage({ prompt: "timeout fixture" }, "sdk-timeout-fixture"), {
    code: "AIDESIGNER_TIMEOUT", idempotencyKey: "sdk-timeout-fixture",
  });

  const abort = new AbortController();
  abort.abort();
  await assert.rejects(testClient.request("GET", "account", { signal: abort.signal }), { code: "AIDESIGNER_ABORTED" });
});

test("CLI bounds streamed downloads, cleans temporary files and preserves existing output", async (t) => {
  const chunk = Buffer.alloc(1024 * 1024);
  const origin = await localServer(t, async (req, res) => {
    res.writeHead(200, { "Content-Type": "image/png" });
    if (req.url.includes("slow")) {
      res.write(chunk);
      return;
    }
    try {
      for (let index = 0; index < 41; index += 1) {
        if (res.destroyed) return;
        if (!res.write(chunk)) await once(res, "drain", { signal: AbortSignal.timeout(2_000) });
      }
      res.end();
    } catch {
      res.destroy();
    }
  });
  const directory = await mkdtemp(join(tmpdir(), "aidesigner-download-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "existing.png");
  await writeFile(output, "original");
  const download = (id, timeoutMs) => cli(["image", "download", id, "--output", output], {
    AIDESIGNER_BASE_URL: origin, AIDESIGNER_DOWNLOAD_TIMEOUT_MS: String(timeoutMs),
  });

  await assert.rejects(download("large", 4_000), { stderr: /exceeds 40 MiB/ });
  await assert.rejects(download("slow", 350), { stderr: /AIDESIGNER_TIMEOUT/ });
  assert.equal(await readFile(output, "utf8"), "original");
  assert.deepEqual(await readdir(directory), ["existing.png"]);
});

test("stdio workflow catalog, templates, Pro, discovery and downloads match hosted routes", async (t) => {
  const catalog = { videoModels: [{ id: "kling_4_5_preview", workflows: { oneClick: true, liteRemake: false, proRemake: false, canvas: true },
    oneClickInput: "approved_storyboard_first_last_frames", supportsScriptPreset: true, supportedResolutions: ["480p", "1080p"] }] };
  const requests = [];
  const url = await localServer(t, async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    requests.push([req.method, req.url, raw ? JSON.parse(raw) : undefined, req.headers["idempotency-key"]]);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.url === "/api/agent/v1/capabilities" ? catalog : { ok: true }));
  });
  const mcp = new Client({ name: "workflow-conformance", version: "1" });
  t.after(() => mcp.close());
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ["packages/mcp-server/dist/index.js"], cwd: root, env: clientEnv(url)
  }));
  const { tools } = await mcp.listTools();
  const names = new Set(tools.map(tool => tool.name));
  assert.equal(names.size, tools.length);
  const { operations } = await import("../packages/api-client/dist/index.js");
  for (const name of Object.keys(operations)) assert.ok(names.has(name), name);
  const runTool = (name, args) => mcp.callTool({ name, arguments: args });
  const idempotencyKey = "operation-123456";
  const cases = [
    ["workflow_capabilities", {}, "GET", "capabilities"],
    ["video_update_settings", { variantId: "v", expectedVersion: 3, targetModel: "omni_flash_components", outputResolution: "360p" },
      "PATCH", "video/variants/v", { expectedVersion: 3, targetModel: "omni_flash_components", outputResolution: "360p" }],
    ["video_list_projects", {}, "GET", "video/projects"],
    ["ecommerce_list_projects", {}, "GET", "ecommerce/projects"],
    ["video_discovery_status", { jobId: "j" }, "GET", "video/discovery-jobs/j"],
    ["video_discover", { mode: "keyword", market: "US", keyword: "mug", confirmed: true, pricingVersion: "v1" },
      "POST", "video/discovery-jobs", { mode: "keyword", market: "US", keyword: "mug", pricingVersion: "v1" }],
    ["video_compile_copy", { projectId: "p", regenerate: true }, "POST", "video/projects/p/compile-copy", { regenerate: true }],
    ["video_update_project", { projectId: "p", changes: { scriptPreset: null } }, "PATCH", "video/projects/p", { scriptPreset: null }],
    ["video_update_settings", { variantId: "v", expectedVersion: 2, subtitleMode: "off" }, "PATCH", "video/variants/v", { expectedVersion: 2, subtitleMode: "off" }],
    ["video_clone_pro", { projectId: "p" }, "POST", "video/projects/p/clone-pro", {}],
    ["video_depth_capture", { projectId: "p" }, "POST", "video/projects/p/depth-capture", {}],
    ["video_pro_prepare", { projectId: "p", rewriteSourceCopy: false }, "POST", "video/projects/p/pro-prepare", { rewriteSourceCopy: false }],
    ["job_status", { jobType: "pro-preparation", jobId: "prep" }, "GET", "video/pro-preparations/prep"],
    ["video_pro_update_copy", { preparationId: "prep", rewrittenScript: "Hi" }, "PATCH", "video/pro-preparations/prep", { rewrittenScript: "Hi" }],
    ["video_pro_generate", { preparationId: "prep", modelId: "model", confirmed: true }, "POST", "video/pro-preparations/prep/videos", { modelId: "model" }],
    ["canvas_video_generate", { prompt: "A mug", modelId: "m", duration: 5, confirmed: true }, "POST", "canvas/video-jobs", { prompt: "A mug", modelId: "m", duration: 5 }],
    ["canvas_video_status", { jobId: "j" }, "GET", "canvas/video-jobs/j"],
    ["asset_download", { domain: "video", assetId: "a" }, "GET", "video/assets/a/download"],
    ["asset_delete", { domain: "ecommerce", assetId: "a", confirmed: true }, "DELETE", "ecommerce/assets/a"],
  ];
  for (const [name, args, method, path, body] of cases) {
    const result = await runTool(name, method === "GET" ? args : { ...args, idempotencyKey });
    assert.ok(!result.isError, name + JSON.stringify(result.content));
    if (name === "workflow_capabilities") assert.deepEqual(JSON.parse(result.content[0].text), catalog);
    assert.deepEqual(requests.pop(), [method, "/api/agent/v1/" + path, body, method === "GET" ? undefined : idempotencyKey]);
  }
  for (const [id, creativeType] of [["detail_trace", "closeup"], ["one_moment", "usage"], ["follow_steps", "usage"], ["show_one_reason", "spoken"]]) {
    const scriptPreset = { version: 1, id };
    if (id === "follow_steps") scriptPreset.steps = ["Open", "Pour"];
    const project = { creationMode: "one_click", creativeType, scriptPreset, targetModel: "kling_4_5_preview",
      imageModel: "gpt-image-2.6", outputResolution: "1080p", targetDurationSec: 10, aspectRatio: "9:16" };
    assert.ok(!(await runTool("video_create_project", { project, idempotencyKey })).isError);
    assert.deepEqual(requests.pop()[2], project);
  }
  assert.ok((await runTool("video_create_project", { project: { scriptPreset: { id: "follow_steps", version: 1 } } })).isError);
  assert.ok((await runTool("video_pro_generate", { preparationId: "p", modelId: "m" })).isError);
  assert.ok((await runTool("asset_download", { domain: "video", assetId: ".." })).isError);
  assert.deepEqual(requests, []);
  const result = await cli(["workflow", "workflow_capabilities"], { AIDESIGNER_BASE_URL: url });
  assert.deepEqual(JSON.parse(result.stdout), catalog);
});

test("reference image transfer uses multipart and bounded MCP image content", async (t) => {
  let uploaded;
  const url = await localServer(t, async (req, res) => {
    if (req.url === "/api/agent/v1/assets/images" && req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      uploaded = { type: req.headers["content-type"], raw };
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ imageUrl: "https://example.invalid/ref" }));
    }
    if (req.url === "/api/agent/v1/images/task/download?index=0") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end("fixture");
    }
    res.writeHead(404);
    res.end();
  });
  const client = new Client({ name: "image-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["packages/mcp-server/dist/index.js"], cwd: root, env: clientEnv(url)
  }));
  const data = Buffer.from("fixture").toString("base64");
  const result = await client.callTool({ name: "image_upload_reference", arguments: { data, mimeType: "image/png" } });
  assert.ok(!result.isError);
  assert.match(uploaded.type, /^multipart\/form-data/);
  assert.match(uploaded.raw, /name="file"/);
  assert.match(uploaded.raw, /fixture/);
  const downloaded = await client.callTool({ name: "image_download", arguments: { taskId: "task" } });
  assert.deepEqual(downloaded.content[0], { type: "image", mimeType: "image/png", data });
  const contract = await readFile(join(root, "skills/aidesigner-workflow/references/tool-contract.md"), "utf8");
  const { tools } = await client.listTools();
  for (const { name } of tools) assert.ok(contract.includes("`" + name + "`"), name + " missing from Skill");
});
