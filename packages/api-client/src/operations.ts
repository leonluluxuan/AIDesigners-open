// Shared by the SDK, CLI and MCP. Identifiers are consumed by the route,
// confirmation flags stay local, and only endpoint fields go into the body.
export const operations = {
  workflow_capabilities: ["GET", "capabilities"],
  video_list_projects: ["GET", "video/projects"],
  ecommerce_list_projects: ["GET", "ecommerce/projects"],
  video_update_project: ["PATCH", "video/projects/:projectId"],
  video_update_settings: ["PATCH", "video/variants/:variantId"],
  video_compile_copy: ["POST", "video/projects/:projectId/compile-copy"],
  video_discover: ["POST", "video/discovery-jobs"],
  video_discovery_status: ["GET", "video/discovery-jobs/:jobId"],
  video_depth_capture: ["POST", "video/projects/:projectId/depth-capture"],
  video_clone_pro: ["POST", "video/projects/:projectId/clone-pro"],
  video_pro_prepare: ["POST", "video/projects/:projectId/pro-prepare"],
  video_pro_update_copy: ["PATCH", "video/pro-preparations/:preparationId"],
  video_pro_generate: ["POST", "video/pro-preparations/:preparationId/videos"],
  canvas_video_generate: ["POST", "canvas/video-jobs"],
  canvas_video_status: ["GET", "canvas/video-jobs/:jobId"],
  asset_download: ["GET", ":domain/assets/:assetId/download"],
  asset_delete: ["DELETE", ":domain/assets/:assetId"],
} as const;

export type Operation = keyof typeof operations;
type Input = Record<string, unknown>;

export function operationRequest(name: Operation, args: Input) {
  if (!Object.hasOwn(operations, name)) throw new Error("Unknown workflow operation.");
  const [method, template] = operations[name];
  const { idempotencyKey, confirmed, ...fields } = args;
  if (["video_discover", "video_pro_generate", "canvas_video_generate", "asset_delete"].includes(name)
    && confirmed !== true) throw new Error("Review with the user first, then set confirmed to true.");
  const path = template.replace(/:(\w+)/g, (_, key: string) => {
    const value = fields[key];
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error("Invalid " + key);
    if (key === "domain" && value !== "video" && value !== "ecommerce") throw new Error("Unknown asset domain.");
    delete fields[key];
    return value;
  });
  if (name === "video_discover" && (!fields.pricingVersion || !fields.market || !fields.mode)) {
    throw new Error("Read workflow_capabilities and select a mode, market and pricingVersion.");
  }
  if (name === "video_pro_prepare" && fields.productAssetIds !== undefined && fields.rewriteSourceCopy !== true) {
    throw new Error("Product references require rewriteSourceCopy.");
  }
  if (name === "video_update_project") {
    if (!fields.changes || typeof fields.changes !== "object" || Array.isArray(fields.changes)) throw new Error("Provide project changes.");
    return { method, path, body: fields.changes };
  }
  return { method, path, body: method === "GET" || method === "DELETE" ? undefined : fields };
}
