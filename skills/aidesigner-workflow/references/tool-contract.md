# Tool contract

## Hosted tools

| Tool | Result |
|---|---|
| `account_get` | membership and credits |
| `workflow_capabilities` | available image and video models, templates, ecommerce, Pro and discovery options |
| `image_upload_reference` | signed reference for ordinary image or canvas requests |
| `image_download` | inline image content for review |
| `video_list_projects`, `ecommerce_list_projects` | recent projects |
| `video_update_project`, `video_update_settings` | draft fields or variant settings |
| `video_compile_copy` | Lite copy compilation or regeneration |
| `video_discover`, `video_discovery_status` | approved TikTok Shop search and results |
| `video_depth_capture`, `video_clone_pro` | standalone capture or copied Pro draft |
| `video_pro_prepare`, `video_pro_update_copy`, `video_pro_generate` | Pro workflow |
| `canvas_video_generate`, `canvas_video_status` | canvas video submission and polling |
| `asset_download`, `asset_delete` | temporary download link or explicitly approved deletion |
| `image_generate` | submitted image task IDs |
| `image_status` | status, progress, public result URLs |
| `asset_upload_init` | direct-upload URL, signature deadline, and required headers, or current asset status |
| `asset_upload_complete` | verified project-owned asset |
| `video_create_project` | project ID and initial state |
| `video_add_source_link` | verified source asset |
| `video_analyze` | analysis job or review state |
| `video_create_source_frames` | source-frame job |
| `video_generate_grids` | storyboard jobs |
| `video_get_review` | public project, analysis, variants, assets, jobs |
| `video_update_copy` | new copy revision |
| `video_confirm_variant` | immutable confirmed revision |
| `video_generate` | final video jobs |
| `job_status` | public status for a named job type |
| `ecommerce_create_project` | ecommerce project |
| `ecommerce_get_project` | project and public batch jobs |
| `ecommerce_generate_plan` | asynchronous A+ plan state |
| `ecommerce_update_plan` | updated draft plan |
| `ecommerce_confirm_plan` | confirmed plan |
| `ecommerce_generate_batch` | durable batch acceptance |
| `try_on_generate` | try-on batch result or jobs |

Send the exact local file bytes to the upload URL with the returned upload headers. Call `asset_upload_complete` afterward. If the upload result is unclear, call complete first. After an expired signature, repeat initialization with the same key and arguments to get a new URL for the same asset. `uploadUrlExpiresAt` is the signature deadline and `expiresAt` is the asset lifetime. For status `uploaded`, proceed to complete. For status `verified`, use the existing asset. If the asset itself expired, initialize a fresh upload. Keep the signed URL out of plans, commits, logs, and project records.

## Idempotency

For each new paid operation, generate a UUID before the first call and retain it with the original arguments. On a network error or timeout, reuse the same key and arguments. For workflows with a `batchId`, retain that ID too. If the API reports that the original request is in progress, respect `Retry-After` and check the original task status when its ID is available. Retain the original operation details for the documented 24-hour replay window. A new request that the user intends to submit gets a new key.

## Errors

- `401`: missing, invalid, revoked, or expired Agent Key;
- `403`: missing scope or account capability;
- `409`: confirmation, revision, lock, or idempotency conflict;
- `410`: expired temporary reference;
- `422`: invalid structured plan or unsupported combination;
- `429`: back off using `Retry-After` when present;
- `5xx`: do not expose or infer internal provider details; retry only when the operation is idempotent.

## Public-response boundary

Hosted tools must not return private prompts, compiled prompts, provider payloads, provider task IDs, internal storage keys, billing record IDs, or raw service errors.
