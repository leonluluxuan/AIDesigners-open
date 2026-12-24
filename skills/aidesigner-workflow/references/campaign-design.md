# Campaign design

Read workflow_capabilities or run `aidesigner ecommerce options`. Check planning.version is 1, inspect modes, designOptions and current model prices. Use a verified productAssetIds array, platform, language, imageModel, dimensionProfile, workflow and selectedModuleIds. Use the module defaultProfile for a single ad. A mixed marketing project can include each module once. The square, story and storefront slots use their individual defaults. The campaign promotion uses dimensionProfile. Use all seven modules for product_set, one for single.

## Choose a route

- Manual is the default for non-A+ projects. Pass design presets and optional confirmedCopy. Optional per-image designPlan takes precedence over global copy.
- External uses your own reasoning. Set planningMode to external and send the approved designPlan with the project. See [a complete request](../../../examples/ecommerce-external.json). Skip hosted plan operations. Manual and external pay for images only.
- AI is required for A+ and optional elsewhere. Set planningMode to ai without designPlan. After approval call ecommerce_generate_plan once, then poll ecommerce_get_project until plan_ready. Review project.blueprint for A+ or project.designPlan otherwise. Send edits to ecommerce_update_plan in the blueprint field, then ecommerce_confirm_plan. Reuse confirmed plans on retries. Do not poll by repeating paid submissions.
- Estimate planCredits once for AI plus model 2k credits per image and one extra credit per A+ image. Confirm the total. Use ecommerce_generate_batch with approved moduleIds and a stable batchId, then poll the project. Keep the same idempotency key for retries of the same operation. Try-on stays separate.

## Direct an external campaign

1. Separate photo-visible shapes and markings from seller-confirmed facts. Do not infer hidden parts, performance, certifications, accessories or discounts. Leave unsupported fields empty.
2. Choose one audience and one reason to buy. Set design.channel from live options for distribution style. Omit design.placement in mixed marketing batches so each module controls its own layout. For brand recognition lead with atmosphere. For conversion lead with an approved offer and keep its conditions adjacent. Without verified terms prefer a product-led concept.
3. Pick IDs from designOptions. Assign lighting to material evidence. Use long edge reflections on metal, transmission on glass, diffuse falloff on matte goods, grazing light on textiles. Preserve original colors. Use brandColor only for accents.
4. Set designPlan.audience and visualSystem once. Vary shot distance, action and hierarchy across images. For each selected module supply moduleId and direction describing subject scale, lens, negative space, light, setting, visual proof and reading order. Use overhead for a verified kit, macro for a documented detail and context for use. Recompose for vertical and wide placements. Avoid platform UI, fake buttons and watermarks.
5. Write headline, benefit, offer and cta as exact strings in the target language. Use no added words for noText or modules with overlayText false. Preserve the printed label. Keep approved punctuation, prices, units and qualifiers. Review each image against the source, including crop, spelling and product count.
