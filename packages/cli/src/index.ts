#!/usr/bin/env node
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { AIDesignerApiError, AIDesignerClient, operations, type Operation, resolveIdempotencyKey } from "@aidesigner/api-client";

const MAX_IMAGE_DOWNLOAD_BYTES = 40 * 1024 * 1024;

type Flags = Record<string, string | boolean>;

function parse(argv: string[]) {
  const positionals: string[] = [];
  const flags: Flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]!;
    if (!value.startsWith("--")) {
      positionals.push(value);
      continue;
    }
    const [rawName, inline] = value.slice(2).split("=", 2);
    const next = argv[index + 1];
    if (inline !== undefined) flags[rawName!] = inline;
    else if (next && !next.startsWith("--")) {
      flags[rawName!] = next;
      index += 1;
    } else flags[rawName!] = true;
  }
  return { positionals, flags };
}

async function input(flags: Flags) {
  const path = typeof flags.input === "string" ? flags.input : "";
  if (!path) return {};
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

function idempotency(flags: Flags) {
  if (flags.idempotency === true) throw new Error("--idempotency requires a key.");
  const key = resolveIdempotencyKey(typeof flags.idempotency === "string" ? flags.idempotency : undefined);
  process.stderr.write(`Idempotency-Key: ${key}\n`);
  return key;
}

async function saveImage(response: Response, output: string) {
  if (!response.body) throw new Error("AIDesigner returned an empty download.");
  const body = response.body;
  if (Number(response.headers.get("content-length")) > MAX_IMAGE_DOWNLOAD_BYTES) {
    await body.cancel();
    throw new Error("Image download exceeds 40 MiB.");
  }

  const directory = await mkdtemp(join(dirname(output), ".aidesigner-download-"));
  const temporaryFile = join(directory, "image");
  let bytes = 0;
  try {
    await pipeline(body, async function* (source) {
      for await (const chunk of source) {
        bytes += chunk.byteLength;
        if (bytes > MAX_IMAGE_DOWNLOAD_BYTES) throw new Error("Image download exceeds 40 MiB.");
        yield chunk;
      }
    }, createWriteStream(temporaryFile, { flags: "wx", mode: 0o600 }));
    if (!bytes) throw new Error("AIDesigner returned an empty download.");
    await rename(temporaryFile, output);
    return { output, bytes };
  } catch (error) {
    if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
      throw new AIDesignerApiError("AIDESIGNER_TIMEOUT", "Image download timed out.", 0);
    }
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function help() {
  process.stdout.write(`AIDesigner CLI

Usage:
  aidesigner account
  aidesigner workflow NAME [--input args.json] [--idempotency KEY]
  aidesigner image upload FILE --mime image/png
  aidesigner image generate --input request.json
  aidesigner image status TASK_ID
  aidesigner image download TASK_ID --index 0 --output image.png
  aidesigner video list
  aidesigner video create --input project.json
  aidesigner video get PROJECT_ID
  aidesigner video action ACTION ID [--input body.json]
  aidesigner ecommerce options
  aidesigner ecommerce list
  aidesigner ecommerce create --input project.json
  aidesigner ecommerce get PROJECT_ID
  aidesigner ecommerce action ACTION ID [--input body.json]
  aidesigner request METHOD PATH [--input body.json]

Workflow operations (same fields as MCP):
  ${Object.keys(operations).join(", ")}

Video actions:
  source-link, analyze, copy, source-frames, grids, confirm, generate,
  project-update, variant-update, job, analysis-job, frame-job, grid-job

Ecommerce actions:
  plan, plan-update, confirm, generate, try-on
  planningMode defaults to manual. Use external with designPlan to supply your own
  creatives. Only ai (mandatory for A+) uses paid plan, plan-update and confirm.
  Inspect options before authorizing plan and generation charges.

For write commands, the idempotency key is printed to stderr before the request.
To retry the same operation, pass --idempotency KEY and the original input.
`);
}

async function main() {
  const { positionals, flags } = parse(process.argv.slice(2));
  const [domain, command, id] = positionals;
  if (!domain || domain === "help" || flags.help) return help();
  const client = new AIDesignerClient();
  let result: unknown;

  if (domain === "workflow" && command && Object.hasOwn(operations, command)) {
    const name = command as Operation;
    const args = await input(flags);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Expected a JSON object.");
    result = await client.workflow(name, args as Record<string, unknown>, operations[name][0] === "GET" ? undefined : idempotency(flags));
  }
  else if (domain === "account") result = await client.account();
  else if (domain === "image" && command === "upload" && id) {
    const type = flags.mime;
    if (typeof type !== "string" || !/^image\/(png|webp|jpeg|gif)$/.test(type)) throw new Error("Supply the image MIME type with --mime.");
    result = await client.uploadImageReference(new Blob([await readFile(id)], { type }), basename(id));
  }
  else if (domain === "image" && command === "generate") result = await client.generateImage(await input(flags) as Parameters<typeof client.generateImage>[0], idempotency(flags));
  else if (domain === "image" && command === "status" && id) result = await client.imageStatus(id);
  else if (domain === "image" && command === "download" && id) {
    const index = Number(flags.index ?? 0);
    if (flags.index === true || !Number.isSafeInteger(index) || index < 0) throw new Error("--index must be a non-negative integer.");
    const output = typeof flags.output === "string" ? flags.output : `aidesigner-${encodeURIComponent(id)}.png`;
    const response = await client.downloadImage(id, index);
    result = await saveImage(response, output);
  } else if (domain === "video" && command === "list") result = await client.listVideoProjects();
  else if (domain === "video" && command === "create") result = await client.createVideoProject(await input(flags), idempotency(flags));
  else if (domain === "video" && command === "get" && id) result = await client.getVideoProject(id);
  else if (domain === "video" && command === "action" && positionals[2] && positionals[3]) {
    const action = positionals[2];
    const actionId = encodeURIComponent(positionals[3]);
    const body = await input(flags);
    const table: Record<string, [string, string]> = {
      "source-link": ["POST", `video/projects/${actionId}/source-link`],
      analyze: ["POST", `video/projects/${actionId}/compile-blueprint`],
      copy: ["POST", `video/projects/${actionId}/compile-copy`],
      "source-frames": ["POST", `video/projects/${actionId}/source-frame-sheet`],
      grids: ["POST", `video/variants/${actionId}/grids`],
      confirm: ["POST", `video/variants/${actionId}/confirm`],
      generate: ["POST", `video/variants/${actionId}/videos`],
      "project-update": ["PATCH", `video/projects/${actionId}`],
      "variant-update": ["PATCH", `video/variants/${actionId}`],
      job: ["GET", `video/jobs/${actionId}`],
      "analysis-job": ["GET", `video/analysis-jobs/${actionId}`],
      "frame-job": ["GET", `video/source-frame-jobs/${actionId}`],
      "grid-job": ["GET", `video/grid-jobs/${actionId}`],
    };
    const target = action ? table[action] : undefined;
    if (!target) throw new Error("Unknown video action.");
    result = target[0] === "GET"
      ? await client.request(target[0], target[1])
      : await client.request(target[0], target[1], { body, idempotencyKey: idempotency(flags) });
  } else if (domain === "ecommerce" && command === "list") result = await client.listEcommerceProjects();
  else if (domain === "ecommerce" && command === "options") result = (await client.request<{ecommerce:unknown}>("GET","capabilities")).ecommerce;
  else if (domain === "ecommerce" && command === "create") result = await client.createEcommerceProject(await input(flags), idempotency(flags));
  else if (domain === "ecommerce" && command === "get" && id) result = await client.getEcommerceProject(id);
  else if (domain === "ecommerce" && command === "action" && positionals[2] && positionals[3]) {
    const action = positionals[2];
    const actionId = encodeURIComponent(positionals[3]);
    const body = await input(flags);
    const table: Record<string, [string, string]> = {
      plan: ["POST", `ecommerce/projects/${actionId}/plan`],
      "plan-update": ["PATCH", `ecommerce/projects/${actionId}/plan`],
      confirm: ["POST", `ecommerce/projects/${actionId}/plan/confirm`],
      generate: ["POST", `ecommerce/projects/${actionId}/generate-batch`],
      "try-on": ["POST", "ecommerce/try-on"],
    };
    const target = action ? table[action] : undefined;
    if (!target) throw new Error("Unknown ecommerce action.");
    result = await client.request(target[0], target[1], { body, idempotencyKey: idempotency(flags) });
  } else if (domain === "request" && command && id) {
    const method = command.toUpperCase();
    result = method === "GET"
      ? await client.request(method, id)
      : await client.request(method, id, { body: await input(flags), idempotencyKey: idempotency(flags) });
  } else {
    help();
    process.exitCode = 2;
    return;
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error) => {
  if (error instanceof AIDesignerApiError) {
    process.stderr.write(`${error.code}: ${error.message}\n`);
    if (error.retryAfterSeconds !== undefined) process.stderr.write(`Retry-After: ${error.retryAfterSeconds}\n`);
    process.exitCode = error.status === 401 || error.status === 403 ? 3 : error.status === 429 ? 4 : 1;
    return;
  }
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
