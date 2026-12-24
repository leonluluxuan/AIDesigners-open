# Ecommerce integration guide

[English README](README.md) · [中文说明](README.zh-CN.md) · [Request example](examples/ecommerce-external.json) · [Design plan schema](schemas/ecommerce-design-plan.schema.json)

## Test without a live key

Use Node.js 20 or 22 from the repository root. In one terminal run `npm ci`, `npm test` and then `npm run mock`. In a second terminal run the following block. The subshell keeps the test credentials local to this example.

```bash
(
  export AIDESIGNER_API_KEY=aid_test_local
  export AIDESIGNER_BASE_URL=http://127.0.0.1:4317
  node packages/cli/dist/index.js ecommerce options
  node packages/cli/dist/index.js ecommerce create --input examples/ecommerce-external.json
)
```

Expect `planning.version` to be 1 and the created project to report `planningMode: "external"` with three creatives. The mock accepts the placeholder asset and exercises project transport. It does not run hosted planning, billing or rendering. [Conformance tests](conformance/ecommerce.test.mjs) check that an external request never submits a planning job.

## Connect to the hosted service

Configure `AIDESIGNER_BASE_URL=https://aidesigners.art` and load `AIDESIGNER_API_KEY` from a secret store. Raw HTTPS routes below are relative to `/api/agent/v1/`. Use `Authorization: Bearer <key>` only on the service origin. Request `account:read` for capabilities, `assets:write` for uploads, `ecommerce:write` for projects and renders, and `jobs:read` for status.

1. Read `GET capabilities` or MCP `workflow_capabilities`. The CLI command `ecommerce options` prints the ecommerce subtree. Read the full response for `imageModels` and current prices. Check `ecommerce.planning.version === 1` before using new fields. If absent, stop and tell the user the host cannot accept their design.
2. Upload 1–4 verified references. Use the SDK's `initUpload({domain:"ecommerce", filename, mimeType, declaredBytes}, key)`. PUT the exact bytes to `uploadUrl` with the returned `uploadHeaders`. Never forward the API key. Call `completeUpload("ecommerce", assetId, completionKey)`. On replay, skip PUT for an uploaded asset and skip both steps for a verified asset. Store verified IDs in `productAssetIds`. Keep signed URLs out of prompts, logs and files.
3. Copy the [example](examples/ecommerce-external.json) into a private working file and replace the placeholder. Read the [art direction guide](skills/aidesigner-workflow/references/campaign-design.md). Validate the nested `designPlan` against its schema. The SDK exports `EcommerceProjectInput`, `EcommerceDesign` and `EcommerceDesignPlan` from [api-client](packages/api-client/src/ecommerce.ts).
4. Check the output count, exact text and estimated cost with the user. Creating the project does not submit a paid plan or start rendering.

## Choose the project shape

| Workflow | Selected modules | Planning |
|---|---|---|
| `product_set` | All seven | Defaults to manual |
| `single` | One | Defaults to manual |
| `marketing` | One to four distinct placements | Defaults to manual |
| `a_plus` | One to eight | AI required. Omit design and designPlan. |

- **Manual** accepts `design` IDs from `ecommerce.planning.designOptions` and optional approved copy. Skip hosted plan calls.
- **External** requires one creative per selected module. Each needs `moduleId` and a nonempty `direction`. Keep optional exact `headline`, `benefit`, `offer` and `cta` separate. Omit overlay copy when `design.noText` is true or the module disables `overlayText`. Skip hosted plan calls.
- **AI** starts without a designPlan. Ask for approval before submitting one paid plan for the full selection. Poll the project until `plan_ready`. Review `project.blueprint` for A+ and `project.designPlan` otherwise. Send the edited object under the key `blueprint` in either case. Confirm the reviewed draft before rendering.

For a single marketing slot use its `defaultProfile` where fixed. In a mixed batch omit `design.placement`. Modules 01, 02 and 03 use square, vertical and wide canvases respectively. Module 04 follows `dimensionProfile`. Virtual try-on has a [separate contract](skills/aidesigner-workflow/references/ecommerce-workflow.md).

## CLI, MCP and HTTP sequence

Each CLI entry follows `node packages/cli/dist/index.js ecommerce`. Substitute the returned project ID for ID. HTTP project routes below are relative to `ecommerce/projects`. MCP creation wraps the input as `{project, idempotencyKey}`. Other MCP project operations take `projectId` at the top level.

| Step | CLI | MCP | HTTP |
|---|---|---|---|
| Create | `create --input project.json` | `ecommerce_create_project` | POST collection |
| Inspect | `get ID` | `ecommerce_get_project` | GET `/ID` |
| Submit AI plan | `action plan ID` | `ecommerce_generate_plan` | POST `/ID/plan` |
| Edit AI draft | `action plan-update ID --input edits.json` | `ecommerce_update_plan` | PATCH `/ID/plan` |
| Confirm AI draft | `action confirm ID` | `ecommerce_confirm_plan` | POST `/ID/plan/confirm` |
| Render | `action generate ID --input batch.json` | `ecommerce_generate_batch` | POST `/ID/generate-batch` |

For the external example, go straight from reviewed project to render. Generate a fresh UUID once for each intended batch and save it. Example `batch.json` for the three placements follows.

```json
{
  "batchId": "487a8dd7-e124-48ed-a756-efcf9626690e",
  "moduleIds": ["marketing-01", "marketing-02", "marketing-03"]
}
```

Poll with `get ID` and back off between reads. Charge estimates use the model's 2K credits per image, plus one per A+ image and `planning.planCredits` once for a new hosted plan. A confirmed plan can be reused for a new render. Agent-side model costs are separate.

## Handle errors and retries

- Give each write a distinct stable key via `--idempotency`, MCP `idempotencyKey` or HTTP `Idempotency-Key`. On timeout inspect project status first. Retry the same operation with identical input, key and batch ID. Changing the design is a new operation.
- On a validation error check module IDs, dimensions, overlay rules and missing directions. An expired reference needs a new upload. A conflict can indicate changed input with a reused key or an unconfirmed plan. Inspect the project before submitting another paid action.
- For a service upgrade, update the [client](packages/api-client/src/ecommerce.ts), [CLI](packages/cli/src/index.ts), [MCP tools](packages/mcp-server/src/index.ts), mock, schema, Skill, example and tests together. Run `npm test`. CI checks Node 20 and 22. The CLI and stdio MCP run locally. Rebuild and restart the client after pulling changes.
