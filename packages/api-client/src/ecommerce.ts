export type EcommerceDesign = {
  industry?: string; objective?: string; channel?: string; placement?: string; style?: string;
  composition?: string; palette?: string; lighting?: string; lens?: string;
  surface?: string; brandColor?: string; noText?: boolean;
};
export type EcommerceDesignPlan = {
  visualSystem?: string; audience?: string;
  creatives: Array<{ moduleId: string; direction: string; headline?: string; benefit?: string; offer?: string; cta?: string }>;
};
export type EcommerceProjectInput = {
  selectedModuleIds: string[]; productAssetIds: string[]; productName?: string;
  dimensionProfile: string; imageModel: string; language: string;
  platform: "amazon" | "shopify" | "generic"; userRequirements?: string; confirmedCopy?: string;
} & (
  { workflow: "a_plus"; planningMode?: "ai" } |
  ({ workflow: "single" | "marketing" | "product_set"; design?: EcommerceDesign } &
   ({ planningMode: "external"; designPlan: EcommerceDesignPlan } |
    { planningMode?: "manual"; designPlan?: EcommerceDesignPlan } |
    { planningMode: "ai"; designPlan?: never }))
);

// Old hosts accepted unknown keys and could silently discard art direction.
// Refuse to submit newer project shapes without a matching capability.
export function checkDesignInput(input: unknown, capabilities: unknown) {
  const project = input as Partial<EcommerceProjectInput> & {designPlan?: EcommerceDesignPlan};
  const planning = (capabilities as {ecommerce?: {planning?: {version: number}}})?.ecommerce?.planning;
  if (planning?.version !== 1) throw new Error("This host does not advertise ecommerce planning v1.");
  const mode = project.planningMode ?? (project.workflow === "a_plus" ? "ai" : "manual");
  if (!["ai","manual","external"].includes(mode) || (project.workflow==="a_plus" && mode!=="ai"))
    throw new Error("Invalid planning mode. A+ requires hosted AI planning.");
  if (mode==="ai" && project.designPlan) throw new Error("Edit the returned draft after hosted planning.");
  if (mode==="external") {
    const ids = project.selectedModuleIds;
    const rows = project.designPlan?.creatives;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || !Array.isArray(rows)
      || rows.length !== ids.length || !ids.every(id=>rows.some(row=>row.moduleId===id && row.direction?.trim())))
      throw new Error("Supply one directed creative per selected module.");
  }
}
