/** Brouillon d'une nouvelle recette (module partagé serveur / client). */
export const EMPTY_RECIPE: Record<string, unknown> = {
  slug: "", title: "", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], office_friendly: false, eaten_cold: false,
  is_sos: false, sos_kind: null, protein_main: "poulet", egg_status: "aucun", appliance: "wok_inox", oven_temp_c: null,
  prep_active_min: 10, temps_cuisson_autonome_min: 0, extra_tasks: [], batch_cooking: true, kids_task: null,
  servings_famille: 4, yield_athlete_meals: 1,
  ingredients: [{ name: "", quantity: null, unit: "g", store: "grand_frais", scope: "famille", pantry: false }],
  starch_included: false, weekly_max: null, lego: { starch_options: ["riz_basmati"], instructions: "" }, crudites: false, cooked_veg_swap: null,
  macros_athlete: { protein_g: null, carbs_g: null, fat_g: null }, storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
  reheat_steps: null, steps_md: "",
};

