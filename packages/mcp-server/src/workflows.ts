import { operations, type AIDesignerClient, type Operation } from "@aidesigner/api-client";

type Fields = Record<string, unknown>;
const text = { type: "string", minLength: 1 };
const flag = { type: "boolean" };
const confirmed = { const: true, description: "Only after explicit user approval." };
const list = (maxItems: number) => ({ type: "array", items: text, maxItems, uniqueItems: true });
const choices = (...values: string[]) => ({ type: "string", enum: values });
const domain = choices("video", "ecommerce");
const job = { jobId: text };
const project = { projectId: text };
const preparation = { preparationId: text };
const subtitleMode = choices("native", "off");
const settings = { aspectRatio: text, subtitleMode };
const preset = {
  type: "object", additionalProperties: false,
  properties: {
    id: choices("detail_trace", "one_moment", "follow_steps", "show_one_reason"),
    version: { const: 1 },
    steps: { ...list(2), minItems: 2, items: { ...text, maxLength: 160, pattern: "\\S" } }
  },
  required: ["id", "version"],
  if: { properties: { id: { const: "follow_steps" } } },
  then: { required: ["steps"] },
};
const modelSelection = {
  targetModel: { ...text, description: "Live videoModels[].id. Check workflows for the requested mode and supportsScriptPreset for templates." },
  outputResolution: { ...text, description: "Choose from the selected model's supportedResolutions, including 360p only where listed." }
};
export const projectSchema = {
  type: "object", additionalProperties: true,
  properties: {
    creationMode: choices("one_click", "remake"), remakeTier: choices("lite", "pro"),
    productName: text, targetLanguage: text, sellingPoints: { type: "array", items: text },
    imageModel: { ...text, description: "Storyboard imageModels[].id. Check supportsScriptPreset for templates." },
    ...modelSelection, aspectRatio: text,
    targetDurationSec: { type: "integer", description: "Use oneClickDuration for one-click projects. Templates additionally require 10 or 15 seconds." },
    creativeType: choices("unboxing", "closeup", "usage", "spoken", "before_after"),
    scriptPreset: { anyOf: [preset, { type: "null" }] }
  }
};
const filters = {
  type: "object", additionalProperties: false, properties: {
    minRevenue: { type: "integer", minimum: 0 }, minUnitsSold: { type: "integer", minimum: 0 },
    minViews: { type: "integer", minimum: 0 }, postedWithinDays: { type: "integer", minimum: 0 },
    aiContent: choices("any", "aiOnly", "noAi")
  }
};

const definitions: Record<Operation, [string, Fields, string[]]> = {
  workflow_capabilities: ["Read live models, one-click presets, ecommerce modules, Pro availability and eligible TikTok Shop options and prices. Check oneClickInput for how the selected model uses the approved storyboard.", {}, []],
  video_list_projects: ["List recent video projects for this user.", {}, []],
  ecommerce_list_projects: ["List this user's ecommerce projects.", {}, []],
  video_update_project: ["Update a draft project. Pass editable fields in changes. Set scriptPreset to null to clear.", {
    ...project, changes: projectSchema
  }, ["projectId", "changes"]],
  video_update_settings: ["Change model, ratio, resolution or subtitle settings. Review again before confirming.", {
    variantId: text, expectedVersion: { type: "integer" }, ...modelSelection,
    ...settings, subtitleRiskAcknowledged: flag
  }, ["variantId", "expectedVersion"]],
  video_compile_copy: ["Compile Lite copy after visual analysis and frame extraction. Regeneration can cost credits.", {
    ...project, regenerate: flag
  }, ["projectId"]],
  video_discover: ["Search TikTok Shop after confirming the live price. Pass only the input for the selected mode. Poll video_discovery_status.", {
    mode: choices("keyword", "market", "category", "product", "shop", "creator"),
    market: text, pricingVersion: text, keyword: text, category: text, productRef: text, shopRef: text, creatorRef: text,
    sortBy: choices("revenue", "unitsSold", "views"), filters, period: choices("yesterday", "lastWeek", "lastMonth"),
    pastMonth: text, refresh: flag, confirmed
  }, ["market", "mode", "pricingVersion", "confirmed"]],
  video_discovery_status: ["Poll an owned discovery job. Return candidates, never start a new paid search.", job, ["jobId"]],
  video_depth_capture: ["Start approved depth capture after attaching the source, including while preparing Pro references. Poll job_status with depth. Skip this call if Pro preparation already started.", project, ["projectId"]],
  video_clone_pro: ["Copy an existing Pro project into a new draft.", project, ["projectId"]],
  video_pro_prepare: ["Prepare Pro motion and optionally rewrite source copy. Reuses eligible depth capture for the same source. Only send productAssetIds when rewriting. Poll job_status with pro-preparation.", {
    ...project, rewriteSourceCopy: flag, productAssetIds: list(3)
  }, ["projectId", "rewriteSourceCopy"]],
  video_pro_update_copy: ["Edit the rewritten script on a Pro preparation with rewriting enabled.", {
    ...preparation, rewrittenScript: { ...text, maxLength: 20000 }
  }, ["preparationId", "rewrittenScript"]],
  video_pro_generate: ["Generate from a completed Pro preparation after review. Use a Pro model from workflow_capabilities.", {
    ...preparation, modelId: text, resolution: text, ...settings, referenceAssetIds: list(20), confirmed
  }, ["preparationId", "modelId", "confirmed"]],
  canvas_video_generate: ["Submit a canvas video from a user prompt and optional verified reference images after approval. For kling_4_5_preview, pass zero images for text or one first frame followed by an optional last frame.", {
    prompt: text, modelId: text, duration: { type: "integer", minimum: 1 },
    aspectRatio: text, resolution: text, referenceImageUrls: { type: "array", items: text }, confirmed
  }, ["prompt", "modelId", "duration", "confirmed"]],
  canvas_video_status: ["Poll a canvas video job.", job, ["jobId"]],
  asset_download: ["Get a short-lived download URL for an owned video or ecommerce asset. Never persist the link.", {
    domain, assetId: text
  }, ["domain", "assetId"]],
  asset_delete: ["Delete a user-owned asset only after explicit confirmation of the exact asset.", {
    domain, assetId: text, confirmed
  }, ["domain", "assetId", "confirmed"]]
};

export function workflowTools(client: AIDesignerClient) {
  return (Object.keys(operations) as Operation[]).map(name => {
    const [description, fields, required] = definitions[name];
    const properties: Fields = { ...fields };
    if (operations[name][0] !== "GET") properties.idempotencyKey = { ...text, description: "Stable UUID for retries." };
    return {
      name, description,
      inputSchema: { type: "object", properties, required, additionalProperties: false },
      call: (input: Fields) => client.workflow(name, input)
    };
  });
}
