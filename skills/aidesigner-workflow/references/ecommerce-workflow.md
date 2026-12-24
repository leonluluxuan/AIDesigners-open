# Ecommerce workflow

## Stages

```text
product references → evidence/facts → module contract → exact copy
→ visual plan → review/confirmation → durable batch generation → result review
```

Virtual try-on uses the same evidence rules but assigns separate model and product reference roles.

## Evidence rules

- Treat product photographs and user-supplied fact sheets as evidence.
- Do not infer certifications, measurements, materials, compatibility, medical benefits, prices, or performance claims from appearance alone.
- Keep exact user-approved copy separate from generated visual direction.
- Preserve product count, package contents, label geometry, and visible variants unless explicitly changed.

## Hosted options

Read ecommerce from workflow_capabilities. Reuse ecommerce_list_projects for history. Select the matching workflow and dimension profile, upload product assets, and use the module IDs returned for that workflow. For product_set, single and marketing use manual by default. Read [the design guide](campaign-design.md) to plan externally or use optional hosted AI. Never add paid planning without explicit opt-in. A+ always uses the hosted planner. Keep batchId stable for retries.

## A+ planning

Create a structured module plan before image generation. Each module records its purpose, evidence IDs, exact copy when required, reference roles, and product quantity. The plan is reviewable; it is not a final image prompt.

Hosted mode uses `ecommerce_create_project`, `ecommerce_generate_plan`, `ecommerce_get_project`, optional `ecommerce_update_plan`, `ecommerce_confirm_plan`, and `ecommerce_generate_batch`. Batch generation remains asynchronous and must be polled through the project state.

## Try-on

Read ecommerce.tryOn for preset, action, shot, style, size, product type and output limits. Pass batchId, mode (product_wear or outfit_swap), imageModel, productAssetIds, productTypeId, quantityMode, quantity, sizeId, combinations and either modelPresetId or modelAssetId inside try_on_generate.request. Give every combination a unique id, actionId, shotId and styleId. quantityMode is reference, single or custom. Custom quantity is 1 to 12. Get approval for the output count.

Use exactly one person/model authority and one or more explicit product authorities. Preserve the model's identity and the product's silhouette, material, color, hardware, logos, and quantity. A style reference may change treatment but not product identity.
