import { describe, expect, it } from "vitest";
import { MEAL_SCHEDULE } from "./constants";
import { computeDayPlan, type DayPlan } from "./dayPlan";
import { officeBagItems } from "./daySummary";
import { planInput, wo } from "./fixtures.test-utils";
import { batchTime, daySteps, dinnerAfterTrip, inSession, MIDWEEK_STEP, neededText, nowAndNext, stepToSend, tripTime, vacationSteps, type BatchDay, type MidweekBatch, type ShoppingTrip, type Step, type StepDish, type StepsInput } from "./steps";
import { needsThaw, withBag } from "./storage";
import { oneWay } from "./text";
import { clock, toMinutes } from "./time";

type Session = Parameters<typeof wo>[0];
const MUSCU: Session = { id: "muscu", discipline: "strength", durationMin: 40, tssPlanned: 25, startTime: "12:30", title: "Musculation" };
const HIIT: Session = { id: "hiit", discipline: "strength", durationMin: 20, tssPlanned: 20, startTime: "07:45", title: "HIIT" };
const PISCINE: Session = { id: "piscine", discipline: "swim", durationMin: 40, tssPlanned: 35, startTime: "18:00", title: "Natation" };
const COURSE: Session = { id: "course", discipline: "run", durationMin: 75, tssPlanned: 60, startTime: "12:00", title: "Marche/course" };

const planOf = (date: string, office: boolean, today: Session[] = [], over: Parameters<typeof planInput>[0] = {}): DayPlan =>
  computeDayPlan(planInput({ date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false }, workouts: { yesterday: [], today: today.map((w) => wo({ ...w, date })), tomorrow: [] }, ...over }));

const g = (name: string, quantity: number, scope: "famille" | "athlete" = "famille") => ({ name, quantity, unit: "g" as const, store: "gms" as const, scope, pantry: false, base: null });
const pc = (name: string, quantity: number) => ({ ...g(name, quantity), unit: "piece" as const });
const dish = (id: number, title: string, over: Partial<StepDish> = {}): StepDish => ({ id, title, batch_cooking: true, prep_active_min: 10, temps_cuisson_autonome_min: 0, starch_included: false, lego: { starch_options: ["patate_douce"] }, ingredients: [], yield_athlete_meals: 1, storage: null, reheat_steps: null, steps_md: null, ...over }) as StepDish;

const FROMAGE_BLANC = dish(1, "Fromage blanc, pomme, flocons d'avoine et amandes", { batch_cooking: false, prep_active_min: 5, ingredients: [g("fromage blanc 0 %", 445), g("flocons d'avoine", 35), pc("pomme", 1), g("amandes", 10)], steps_md: "1. Fromage blanc dans une boîte.\n2. Pomme en dés, avoine, amandes.\n3. Prêt en 5 minutes, se transporte au bureau." });
const CHILI = dish(2, "Chili doux de dinde", { reheat_steps: "2 min 30 au micro-ondes, couvert.", ingredients: [g("dinde hachée", 540), g("dessert de l'Athlète skyr", 0)] });
const COTTAGE = dish(3, "Cottage cheese, ananas et menthe", { batch_cooking: false, prep_active_min: 5, steps_md: "1. Cottage cheese dans un bol, ananas égoutté, menthe.\n2. Au bureau : le tout dans une boîte." });
const POULET = dish(4, "Poulet miel-moutarde et légumes rôtis", { batch_cooking: false, prep_active_min: 8, reheat_steps: "2 min 30 au micro-ondes, couvert.", steps_md: "1. Chauffer la sauce 2 min.\n2. Ajouter le poulet, 4 min à couvert.\n4. Boîte bureau : assembler la veille au soir." });
const BIRCHER = dish(5, "Bircher suisse : avoine, pomme râpée et noisettes", { batch_cooking: false, prep_active_min: 5, ingredients: [g("skyr 0 %", 320), pc("pomme", 1)], steps_md: "1. La veille : skyr, avoine, pomme râpée avec la peau.\n2. Une nuit au réfrigérateur.\n3. Le matin : noisettes concassées." });
const OEUFS = dish(6, "Boîte œufs durs, skyr et pomme", { batch_cooking: false, prep_active_min: 5, temps_cuisson_autonome_min: 10, ingredients: [pc("œufs", 2), pc("pomme", 1)], steps_md: "1. Œufs durs : 10 min dans l'eau bouillante, eau froide, écaler.\n2. Œufs durs coupés en deux ; skyr dans un pot.\n3. Pomme à côté. Se mange froid au bureau." });
const COLIN = dish(7, "Colin laqué au miso", { batch_cooking: false, appliance: "four_180", oven_temp_c: 200, prep_active_min: 10, temps_cuisson_autonome_min: 12, storage: { mode: "frigo", keeps_days: 2, thaw_lead_h: 12 }, ingredients: [g("filets de colin d'Alaska", 640), g("filets de colin d'Alaska", 25, "athlete"), g("brocoli", 900)], steps_md: "1. Badigeonner de laque.\n2. Four 200 °C, 12 min." });
const PORC = dish(8, "Porc braisé chinois", { storage: { mode: "congelateur", keeps_days: 60, thaw_lead_h: 24 }, lego: { starch_options: ["quinoa"] } });

const base = (plan: DayPlan, over: Partial<StepsInput> = {}): StepsInput => ({
  plan, dishes: {}, lunchIsLeftover: false, wakeAt: "06:15", weighIn: false, tape: false, creatineG: null, homeAt: "19:10", partnerHome: true, tasks: [], goMin: 5, tomorrow: { dishes: {}, bag: [] }, ...over,
});
const lines = (s: Step | undefined) => s?.lines.map((l) => l.text) ?? [];
const at = (steps: readonly Step[], time: string) => steps.find((s) => s.time === time);
const show = (steps: readonly Step[]) => steps.map((s) => `${clock(s.time)} ${s.title}`);

describe("un lundi de bureau, muscu à 12 h 30", () => {
  const tomorrowPlan = planOf("2027-01-05", true, [MUSCU]);
  const tomorrow = { petit_dejeuner: BIRCHER, dejeuner: POULET, collation: COTTAGE, diner: PORC };
  const input = base(planOf("2027-01-04", true, [MUSCU]), {
    dishes: { petit_dejeuner: FROMAGE_BLANC, dejeuner: CHILI, collation: COTTAGE, diner: POULET }, weighIn: true, tape: true,
    servings: new Map([["2027-01-04:diner", { ingredients: [], aside: 0.24, mine: 0.4, count: null }]]),
    tomorrow: { dishes: tomorrow, bag: officeBagItems(tomorrowPlan, tomorrow) },
  });
  const steps = daySteps(input);

  it("une consigne à la fois, du réveil au sac de demain", () => {
    expect(show(steps)).toEqual([
      "6 h 15 Pèse-toi, puis prends tes 4 mesures", "7 h 15 Pars à vélo", "8 h 20 Petit-déjeuner", "11 h 50 Bois ton shaker avant ta séance",
      "12 h 25 Pars à la muscu", "13 h 10 Déjeuner", "16 h 30 Collation", "18 h 45 Rentre à vélo", "19 h 30 Dîner", "20 h Prépare ton sac de demain, 10 min",
    ]);
  });
  it("chaque quantité est écrite", () => {
    expect(lines(at(steps, "11:50"))).toEqual(["18 g de Clear Whey dans de l'eau."]);
    expect(lines(at(steps, "12:25"))).toEqual(["40 min, jusqu'à 13 h 10."]);
    expect(lines(at(steps, "13:10"))[0]).toMatch(/^100 g de carottes râpées avec 1 c\. à soupe d'huile de colza\.$/);
    expect(lines(at(steps, "13:10"))[1]).toMatch(/^Ta boîte : Chili doux de dinde, avec \d+ g de patate douce rôtie\.$/);
    expect(lines(at(steps, "13:10"))).toContain("Pour réchauffer : 2 min 30 au micro-ondes, couvert.");
  });
  it("le conjoint finit le dîner et garde sa boîte de demain ; seule, c'est elle, avant de servir", () => {
    const dinner = (over: Partial<StepsInput> = {}) => lines(at(daySteps({ ...input, ...over }), "19:30"));
    expect(lines(at(steps, "18:45"))).toEqual(["Ton conjoint finit le dîner (8 min)."]);
    expect(dinner()[0]).toBe("Ton conjoint garde d'abord ta boîte de demain.");
    expect(dinner().filter((l) => /de côté/.test(l))).toEqual([]);
    expect(dinner({ partnerHome: false })[0]).toBe("Avant de servir, mets un quart du plat de côté : c'est ta boîte de demain.");
    expect(dinner().find((l) => /^Poulet/.test(l))).toMatch(/^Poulet miel-moutarde et légumes rôtis : un gros tiers du reste, avec \d+ g de patate douce rôtie\.$/);
  });
  it("à la maison le lendemain : ce qui est gardé est le déjeuner", () => {
    const servings = new Map([["2027-01-10:diner", { ingredients: [{ name: "colin", quantity: 330, unit: "g" as const }], aside: 0.5, mine: null, count: null }]]);
    const steps = daySteps(base(planOf("2027-01-10", false), { dishes: { diner: COLIN }, servings }));
    expect(lines(at(steps, "19:30"))[0]).toBe("Avant de servir, mets la moitié du plat de côté : c'est le déjeuner de demain.");
    // Les quantités de ce repas, pas celles de la fiche.
    expect(at(steps, "19:05")!.lines[0]!.how![0]).toBe("Il te faut : 330 g de colin.");
  });
  it("le soir : le sac, avec les minutes, les quantités et la recette de ce qui se prépare ; pas les électrolytes, toujours dans le sac", () => {
    const soir = steps.at(-1)!;
    expect(soir.id).toBe("soir");
    expect(lines(soir)[0]).toBe("Petit-déjeuner, 5 min : Bircher suisse (avoine, pomme râpée et noisettes).");
    expect(soir.lines[0]!.how).toEqual(["Il te faut : 320 g de skyr 0 %, 1 pomme.", "Skyr, avoine, pomme râpée avec la peau.", "Une nuit au réfrigérateur.", "Noisettes concassées."]);
    // La boîte vient du dîner de ce soir : rien à cuisiner.
    expect(lines(soir)[1]).toMatch(/^Boîte du déjeuner : Poulet miel-moutarde et légumes rôtis, avec \d+ g de patate douce rôtie\.$/);
    expect(soir.lines[1]!.how).toBeUndefined();
    expect(lines(soir).join(" ")).toContain("Avant la séance, à 11 h 50 : 18 g de Clear Whey dans de l'eau.");
    expect(lines(soir).join(" ")).not.toMatch(/électrolytes/i);
  });
  it("mensurations : la page pour les noter est à portée de main", () => {
    expect(steps[0]!.link).toEqual({ label: "Noter mes mesures", href: "/progres#mesures", telegram: "Note-les dans l'appli : Mes progrès." });
  });
});

describe("un jeudi chargé : HIIT le matin, piscine après le bureau", () => {
  const steps = daySteps(base(planOf("2027-03-11", true, [HIIT, PISCINE]), { dishes: { diner: PORC } }));
  it("l'en-cas avant de partir, le shaker au vestiaire, puis le retour ; rien pendant la nage", () => {
    expect(show(steps)).toEqual([
      "6 h 15 Sors le dîner du congélateur", "7 h Mange un en-cas avant ta séance", "7 h 15 Pars à vélo", "7 h 40 Fais ton HIIT", "9 h Petit-déjeuner", "12 h 30 Déjeuner",
      "16 h Collation", "17 h 55 Va nager", "18 h 40 Au vestiaire, bois ton shaker", "19 h 30 Dîner", "20 h Ta journée est finie",
    ]);
    expect(lines(at(steps, "07:00"))).toEqual(["½ banane et 1 compote."]);
    expect(lines(at(steps, "18:40"))).toEqual(["49 g de Clear Whey dans de l'eau.", "Puis rentre à vélo.", "Ton conjoint réchauffe le dîner."]);
  });
  it("séance du soir faite à la maison, après le retour : on rentre d'abord", () => {
    const home = daySteps(base(planOf("2027-03-11", true, [{ ...PISCINE, title: "Home trainer", discipline: "ride", startTime: "20:00" }])));
    const order = show(home).join(" | ");
    expect(order).toMatch(/18 h 45 Rentre à vélo.*19 h 55 Monte sur le home trainer/);
    expect(order).not.toContain("vestiaire");
  });
});

describe("à la maison", () => {
  it("la gourde se prépare avec l'en-cas, et se boit pendant la séance", () => {
    const steps = daySteps(base(planOf("2027-01-06", false, [COURSE])));
    expect(lines(at(steps, "11:20"))).toEqual(["18 g de Clear Whey dans de l'eau et 1 compote.", "Prépare ta gourde : 500 ml d'eau, 5 c. à soupe de sirop de citron et 2 pincées de sel."]);
    expect(at(steps, "11:55")).toMatchObject({ title: "Pars pour ta marche/course", until: "13:15" });
    expect(lines(at(steps, "11:55"))).toContain("Bois ta gourde pendant la séance.");
  });
  it("sans en-cas avant la séance : la gourde a sa propre consigne", () => {
    const steps = daySteps(base(planOf("2027-01-09", false, [{ ...COURSE, startTime: "15:30" }])));
    const alone = steps.find((s) => s.id.startsWith("gourde:"));
    const withSnack = steps.find((s) => s.kind === "prise" && lines(s).some((l) => l.startsWith("Prépare ta gourde")));
    expect(!!alone || !!withSnack).toBe(true);
    if (alone) expect(toMinutes(alone.time)).toBe(toMinutes("15:30") - 20);
  });
  it("réveil : dit avec la première consigne, jamais à 6 h 15 un jour sans bureau", () => {
    const steps = daySteps(base(planOf("2027-01-06", false, [COURSE]), { weighIn: true, dishes: { petit_dejeuner: FROMAGE_BLANC, diner: COLIN } }));
    expect(steps[0]!.title).toBe("Petit-déjeuner, 5 min à préparer");
    expect(toMinutes(steps[0]!.time)).toBeGreaterThanOrEqual(toMinutes("07:30"));
    expect(lines(steps[0]).slice(0, 2)).toEqual(["Pèse-toi avant de manger.", "Sors du congélateur et mets au frigo : filets de colin d'Alaska, pour « Colin laqué au miso »."]);
    // Quantités de sa part, et rien sur le bureau.
    expect(steps[0]!.lines[2]!.how).toEqual(["Il te faut : 445 g de fromage blanc 0 %, 35 g de flocons d'avoine, 1 pomme, 10 g d'amandes.", "Fromage blanc dans une boîte.", "Pomme en dés, avoine, amandes.", "Prêt en 5 minutes."]);
  });
  it("dîner à cuisiner : une consigne à l'heure où commencer, avec les étapes", () => {
    const steps = daySteps(base(planOf("2027-01-10", false), { dishes: { diner: COLIN } }));
    expect(at(steps, "19:05")).toMatchObject({ id: "cuisine:diner", title: "Prépare le dîner", until: "19:30" });
    expect(at(steps, "19:05")!.lines[0]).toEqual({ text: "Colin laqué au miso : 22 min.", recipeId: 7, how: ["Il te faut : 665 g de filets de colin d'Alaska, 900 g de brocolis en fleurettes surgelés.", "Allume le four à 200 °C.", "Badigeonner de laque.", "Four 200 °C, 12 min."] });
  });
  it("déjeuner à cuisiner juste après la séance : dit avec le repas, minutes comprises", () => {
    const steps = daySteps(base(planOf("2027-01-06", false, [COURSE]), { dishes: { dejeuner: COLIN } }));
    expect(steps.some((s) => s.id === "cuisine:dejeuner")).toBe(false);
    expect(at(steps, "13:15")!.title).toBe("Déjeuner, 22 min à préparer");
  });
  it("reste du dîner de la veille : à réchauffer, pas à recuisiner", () => {
    const steps = daySteps(base(planOf("2027-01-10", false), { dishes: { dejeuner: POULET }, lunchIsLeftover: true }));
    expect(steps.some((s) => s.id === "cuisine:dejeuner")).toBe(false);
    expect(lines(steps.find((s) => s.id === "prise:dejeuner"))).toContain("Pour réchauffer : 2 min 30 au micro-ondes, couvert.");
  });
  it("jour sans séance : la marche a son heure", () => {
    expect(at(daySteps(base(planOf("2027-01-09", false))), "11:00")).toMatchObject({ id: "marche", title: "Va marcher 30 min", until: "11:30" });
  });
  it("œufs durs cuits la veille : ni recomptés ni répétés", () => {
    const steps = daySteps(base(planOf("2027-01-09", false), { dishes: { petit_dejeuner: OEUFS } }));
    expect(steps[0]!.title).toBe("Petit-déjeuner, 5 min à préparer");
    expect(steps[0]!.lines[0]!.how).toEqual(["Il te faut : 2 œufs, 1 pomme.", "Œufs durs coupés en deux ; skyr dans un pot.", "Pomme à côté."]);
  });
});

describe("le soir pour demain", () => {
  const plan = planOf("2027-01-09", false);
  const soir = (over: Partial<StepsInput>) => daySteps(base(plan, over)).at(-1)!;
  it("rien à préparer : la journée est finie", () => {
    expect(soir({})).toMatchObject({ id: "soir", time: "20:00", title: "Ta journée est finie", lines: [] });
  });
  it("demain à la maison : ce qui décongèle, les œufs, et le petit-déjeuner qui se fait la veille", () => {
    const s = soir({ tasks: [{ kind: "oeufs", text: "…", order: "Cuis 2 œufs durs : 10 min à l'eau bouillante.", min: 0 }], tomorrow: { dishes: { petit_dejeuner: BIRCHER, dejeuner: COLIN, diner: PORC }, bag: [] } });
    expect(s.title).toBe("Prépare demain, 5 min");
    expect(lines(s)).toEqual([
      "Sors du congélateur et mets au frigo : filets de colin d'Alaska, pour « Colin laqué au miso ».", "Cuis 2 œufs durs : 10 min à l'eau bouillante.",
      "Prépare le petit-déjeuner de demain, 5 min : Bircher suisse (avoine, pomme râpée et noisettes).",
    ]);
    // Le dîner de demain décongèle demain matin ; les noisettes attendent le matin.
    expect(s.lines[2]!.how!.join(" ")).not.toMatch(/noisettes concassées/i);
  });
  it("dîner tardif : le sac se prépare après, jamais avant 20 h", () => {
    const late = daySteps(base(planOf("2027-01-04", false, [{ ...PISCINE, startTime: "19:30", durationMin: 60 }])));
    const dinner = late.find((s) => s.id === "prise:diner")!;
    expect(toMinutes(late.at(-1)!.time)).toBe(Math.max(toMinutes("20:00"), toMinutes(dinner.time) + 30));
  });
});

describe("règles tenues tous les jours", () => {
  const days: [string, StepsInput][] = [
    ["bureau muscu", base(planOf("2027-01-04", true, [MUSCU]), { dishes: { petit_dejeuner: FROMAGE_BLANC, dejeuner: CHILI, collation: COTTAGE, diner: POULET }, weighIn: true, tape: true, creatineG: 3 })],
    ["bureau double", base(planOf("2027-03-11", true, [HIIT, PISCINE]), { dishes: { diner: PORC } })],
    ["bureau seule le soir", base(planOf("2027-01-05", true, [MUSCU]), { dishes: { diner: POULET }, partnerHome: false })],
    ["course", base(planOf("2027-01-06", false, [COURSE]), { dishes: { petit_dejeuner: OEUFS, dejeuner: COLIN, collation: COTTAGE, diner: POULET } })],
    ["repos", base(planOf("2027-01-09", false), { dishes: { petit_dejeuner: BIRCHER, dejeuner: COLIN, diner: COLIN } })],
    ["sans menu", base(planOf("2027-01-08", false, [{ ...COURSE, startTime: null }]))],
    ["déplacement", base(planOf("2027-01-06", false, [], { travel: { today: true, tomorrow: false } }), { weighIn: true, dishes: { diner: COLIN } })],
    ["lutéale", base(planOf("2027-01-06", false, [COURSE], { options: { luteal: true } }))],
  ];
  it.each(days)("%s : dans l'ordre, une seule à la fois, rien pendant une séance", (_, input) => {
    const steps = daySteps(input);
    const times = steps.map((s) => toMinutes(s.time));
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    for (const [k, s] of steps.entries()) {
      expect(toMinutes(s.until), s.id).toBeGreaterThan(toMinutes(s.time));
      if (steps[k + 1]) expect(toMinutes(s.until), s.id).toBeLessThanOrEqual(toMinutes(steps[k + 1]!.time));
      for (const e of input.plan.sessions.filter((x) => x.category !== "commute"))
        if (s.id !== `seance:${e.workout.id}`) expect(toMinutes(s.time) > toMinutes(e.start) && toMinutes(s.time) < toMinutes(e.end), `${s.id} pendant ${e.workout.title}`).toBe(false);
    }
    // Toutes les prises du plan ont leur consigne.
    expect(steps.flatMap((s) => s.logKeys).length).toBe(input.plan.intakes.length);
  });
  it.each(days)("%s : ni « ou », ni fourchette, ni mot technique", (_, input) => {
    const text = daySteps(input).flatMap((s) => [s.title, ...lines(s)]).join("\n");
    expect(text).not.toMatch(/\bou\b|\d\s*[–-]\s*\d|≈|~|tampon|glut|cran\b|mini-/i);
    expect(text).not.toContain("undefined");
  });
  it("seule le soir : le dîner se prépare au retour, pas avant d'être rentrée", () => {
    const steps = daySteps(days[2]![1]);
    expect(lines(at(steps, "18:45"))).toEqual([]);
    expect(at(steps, "19:20")).toMatchObject({ id: "cuisine:diner" });
  });
  it("déplacement : le nécessaire à emporter, et l'ordre de l'assiette", () => {
    const steps = daySteps(days[6]![1]);
    const text = steps.flatMap(lines).join(" ");
    expect(text).toContain("Emporte ton shaker");
    expect(text).toContain("les protéines d'abord");
    expect(text).not.toContain("congélateur");
  });
  it("phase lutéale : l'eau en plus, dite une seule fois, avec la première prise après la séance", () => {
    const water = daySteps(days[7]![1]).filter((s) => lines(s).some((l) => l.startsWith("Bois aussi 500 ml")));
    expect(water.map((s) => s.id)).toEqual(["prise:dejeuner"]);
  });
});

describe("maintenant, ensuite, et le message à envoyer", () => {
  const steps = daySteps(base(planOf("2027-01-04", true, [MUSCU])));
  const none = new Set<string>();
  it("maintenant : la consigne en cours ; entre deux, rien à faire jusqu'à la suivante", () => {
    expect(nowAndNext(steps, "12:40", none)).toMatchObject({ now: { title: "Pars à la muscu" }, next: { title: "Déjeuner" } });
    expect(nowAndNext(steps, "10:00", none)).toMatchObject({ now: null, next: { time: "11:50" } });
    expect(nowAndNext(steps, "05:00", none)).toMatchObject({ now: null, next: { time: "07:15" } });
    expect(nowAndNext(steps, "21:00", none)).toMatchObject({ now: { id: "soir" }, next: null });
  });
  it("« Fait » : l'écran passe à la suite", () => {
    expect(nowAndNext(steps, "13:15", new Set(["prise:dejeuner"]))).toMatchObject({ now: null, next: { title: "Collation" } });
    expect(nowAndNext(steps, "12:40", new Set(["prise:dejeuner"])).next!.title).toBe("Collation");
  });
  it("un message par consigne, à son heure, une seule fois", () => {
    expect(stepToSend(steps, "11:49", new Set(steps.filter((s) => s.time < "11:50").map((s) => s.id)), none).send).toBeNull();
    expect(stepToSend(steps, "11:50", new Set(["trajet:aller", "prise:petit_dejeuner"]), none).send!.time).toBe("11:50");
    expect(stepToSend(steps, "11:50", new Set(steps.map((s) => s.id)), none).send).toBeNull();
  });
  it("après un arrêt : la dernière seulement, si elle date de moins d'une heure ; les autres sans bruit", () => {
    const r = stepToSend(steps, "13:20", none, none);
    expect(r.send!.title).toBe("Déjeuner");
    expect(r.skip).toEqual(steps.filter((s) => s.time < "13:10").map((s) => s.id));
    expect(stepToSend(steps, "15:30", none, none)).toEqual({ send: null, skip: steps.filter((s) => s.time < "15:30").map((s) => s.id) });
  });
  it("déjà faite : pas de message pour rien", () => {
    expect(stepToSend(steps, "16:30", new Set(steps.filter((s) => s.time < "16:30").map((s) => s.id)), new Set(["prise:collation"]))).toEqual({ send: null, skip: ["prise:collation"] });
  });
});

describe("séance en cours, vacances", () => {
  it("rien ne part pendant une séance prévue ; ni le vélotaf, ni une séance déjà faite ne comptent", () => {
    const plan = planOf("2027-01-04", true, [MUSCU]);
    expect(["12:29", "12:30", "13:09", "13:10"].map((t) => inSession(plan, t))).toEqual([false, true, true, false]);
    expect(inSession(plan, "07:30")).toBe(false);
    expect(inSession(planOf("2027-01-04", true, [{ ...MUSCU, status: "completed" }]), "12:45")).toBe(false);
  });
  it("vacances : la gourde et le départ, rien d'autre", () => {
    expect(show(vacationSteps({ plan: planOf("2027-01-06", false, [COURSE]), goMin: 5 }))).toEqual(["11 h 40 Prépare ta gourde", "11 h 55 Pars pour ta marche/course"]);
    expect(vacationSteps({ plan: planOf("2027-01-06", false), goMin: 5 })).toEqual([]);
  });
  it("dernier jour de vacances : de quoi manger demain, après la séance de midi, puis le sac", () => {
    const bag: Step = { id: "soir", kind: "soir", time: "20:00", until: "23:59", title: "Prépare ton sac de demain", lines: [{ text: "Petit-déjeuner." }], logKeys: [] };
    const last = (buy: string[], b = bag, sessions = [COURSE]) => vacationSteps({ plan: planOf("2027-01-06", false, sessions), goMin: 5 }, { buy, bag: b });
    const steps = last(["2 bananes", "220 ml de lait"]);
    expect(show(steps)).toEqual(["11 h 40 Prépare ta gourde", "11 h 55 Pars pour ta marche/course", "13 h 15 En rentrant, achète de quoi manger demain", "20 h Prépare ton sac de demain"]);
    expect(steps[2]!.lines).toEqual([{ text: "2 bananes, 220 ml de lait." }]);
    // Le bouton est « Fait » : une journée de vacances ne se valide pas.
    expect(steps[3]!.id).toBe("sac");
    expect(show(last(["1 banane"], bag, []))).toEqual(["12 h En rentrant, achète de quoi manger demain", "20 h Prépare ton sac de demain"]);
    expect(last([], { ...bag, lines: [] }, [])).toEqual([]);
  });
});

describe("une seule façon de faire", () => {
  it("la première variante écrite, sans toucher au reste", () => {
    for (const [from, to] of [
      ["Tranches couvertes, 2 min au micro-ondes (ou 10 min au four 150 °C)", "Tranches couvertes, 2 min au micro-ondes"],
      ["Orange en morceaux et pistaches. Se mange chaud ou froid, au bureau aussi.", "Orange en morceaux et pistaches. Se mange chaud, au bureau aussi."],
      ["Un dîner + une boîte (frigo 3 jours, ou congélateur). Plat gras.", "Un dîner + une boîte (frigo 3 jours). Plat gras."],
      ["Skyr salé, herbes (ciboulette ou herbes de Provence) : il sert de sauce.", "Skyr salé, herbes (ciboulette) : il sert de sauce."],
      ["Pots ou sachets de 300 g ; se congèle.", "Pots ; se congèle."],
      ["1,5 dl ou 2,5 dl d'eau, dès que l'eau bout", "1,5 dl, dès que l'eau bout"],
      ["Poivre et courgettes : 4 min", "Poivre et courgettes : 4 min"],
      ["Air Fry 200 °C, 16 à 18 min en retournant à mi-cuisson.", "Air Fry 200 °C, 18 min en retournant à mi-cuisson."],
      ["Mixer lait, whey nature et banane au blender (arôme au choix : cacao, cannelle, vanille).", "Mixer lait, whey nature et banane au blender."],
      ["Graines de sésame (facultatif).", ""],
      ["Déjeuner de 12 h à 13 h", "Déjeuner de 12 h à 13 h"],
    ]) expect(oneWay(from!)).toBe(to);
  });
});

describe("ce qu'il faut sortir", () => {
  it("poids, pièces et bouquets se lisent comme on les dit", () => {
    expect(neededText({ ingredients: [g("crevettes crues", 680), g("crevettes crues", 50, "athlete"), g("huile d'olive", 15), pc("ail", 2), pc("persil", 1), pc("concombre", 2), pc("œufs", 1), pc("ananas", 1), pc("wraps au blé complet", 1), g("skyr 0 % ou yaourt (dessert de l'Athlète)", 100, "athlete")] }))
      .toBe("730 g de crevettes crues, 15 g d'huile d'olive, 10 g d'ail coupé surgelé, 20 g de persil coupé surgelé, 2 concombres, 1 œuf, 1 ananas, 1 wrap au blé complet");
    expect(neededText({ ingredients: [pc("salade verte", 2), pc("citrons verts", 1), pc("citron vert", 2), pc("wraps semi-complets", 3), pc("barre protéinée de 45 g environ", 2), pc("yaourt nature", 2)] }))
      .toBe("2 salades vertes, 3 citrons verts, 3 wraps au blé complet, 2 barres protéinées de 45 g, 2 yaourts nature");
  });
  it("épices, miel, moutarde : en cuillères ou en pincée, personne ne pèse 3 g ; au-delà de cinq cuillères, au poids", () => {
    expect(neededText({ ingredients: [g("cannelle", 1), g("paprika doux", 5), g("herbes de Provence", 5), g("cumin", 3), g("miel", 20), g("moutarde à l'ancienne", 30), g("moutarde", 100), g("miso blanc", 35)] }))
      .toBe("1 pincée de cannelle, 2 c. à café de paprika doux, 1 ½ c. à soupe d'herbes de Provence, 1 c. à café de cumin, 1 c. à soupe de miel, 2 c. à soupe de moutarde à l'ancienne, 100 g de moutarde, 1 ½ c. à soupe de miso blanc");
  });
});

describe("un imprévu, dans les consignes", () => {
  const MONDAY = "2027-01-04";
  it("resto : une seule règle à l'heure du dîner, rien à cuisiner, rien à valider", () => {
    const steps = daySteps(base(planOf("2027-01-10", false), { dishes: { diner: COLIN }, dinnerOut: true }));
    expect(steps.find((s) => s.id === "prise:diner")).toMatchObject({ time: "19:30", title: "Au resto", logKeys: [], lines: [{ text: "Viande ou poisson, des légumes, un féculent." }] });
    expect(steps.some((s) => s.id === "cuisine:diner")).toBe(false);
    const office = daySteps(base(planOf(MONDAY, true), { dishes: { diner: POULET }, dinnerOut: true }));
    expect(lines(office.find((s) => s.id === "trajet:retour"))).toEqual([]);
  });
  it("dîner déjà noté « autre chose » : plus de consigne pour le cuisiner", () => {
    const steps = daySteps(base(planOf("2027-01-10", false), { dishes: { diner: COLIN }, eatenOtherwise: new Set(["diner"]) }));
    expect(steps.some((s) => s.id === "cuisine:diner")).toBe(false);
  });
  it("version facile : la séance dit pourquoi et comment", () => {
    const walk = daySteps(base(planOf("2027-01-07", false, [{ ...HIIT, title: "Marche", discipline: "walk", tssPlanned: null, eased: { title: "HIIT", durationMin: 20 } }])));
    expect(walk.find((s) => s.kind === "seance")).toMatchObject({ title: "Pars marcher" });
    expect(lines(walk.find((s) => s.kind === "seance"))).toEqual(["20 min, jusqu'à 8 h 05.", "À la place de « HIIT » : tu as mal récupéré cette nuit. Rien à rattraper."]);
    const gym = daySteps(base(planOf(MONDAY, true, [{ ...MUSCU, durationMin: 25, eased: { title: "Musculation", durationMin: 40 } }])));
    expect(lines(gym.find((s) => s.kind === "seance"))[1]).toBe("Version courte : charges légères, la moitié des séries. Tu as mal récupéré cette nuit. Rien à rattraper.");
  });
  it("petit-déjeuner pas pris : ce qu'il faut ajouter est écrit au déjeuner et à la collation", () => {
    const steps = daySteps(base(planOf("2027-01-10", false, [], { breakfastSkipped: true }), { dishes: { dejeuner: CHILI, collation: COTTAGE } }));
    for (const id of ["prise:dejeuner", "prise:collation"]) expect(lines(steps.find((s) => s.id === id))).toContain("Ajoute 150 g de skyr 0 % et 1 fruit.");
    expect(lines(steps.find((s) => s.id === "prise:diner")).join(" ")).not.toContain("Ajoute");
  });
  it("secours au bureau : à acheter tout prêt, pas dans une boîte ; pas de menu : quand même quelque chose à manger", () => {
    const sos = dish(9, "SOS Secours bureau : jambon & wrap", { batch_cooking: false, prep_active_min: 3, sos_kind: "secours_bureau", lego: { starch_options: [] }, ingredients: [g("jambon", 160, "athlete"), pc("wraps semi-complets", 2)] });
    const steps = daySteps(base(planOf(MONDAY, true), { dishes: { dejeuner: sos } }));
    expect(lines(steps.find((s) => s.id === "prise:dejeuner"))).toContain("Achète près du bureau : 160 g de jambon, 2 wraps au blé complet.");
    const eve = daySteps(base(planOf("2027-01-03", false), { tomorrow: { dishes: { dejeuner: sos }, bag: officeBagItems(planOf(MONDAY, true), { dejeuner: sos }) } })).at(-1);
    expect(lines(eve)).toContain("Déjeuner : rien à emporter, tu l'achètes près du bureau.");
    expect(lines(steps.find((s) => s.id === "prise:diner"))).toContain("Rien au menu : touche « Un imprévu ? », puis « Pas de dîner ».");
    expect(lines(steps.find((s) => s.id === "prise:collation"))).toContain("250 g de skyr 0 % et 1 fruit.");
  });
});

describe("samedi : les courses", () => {
  const SATURDAY = "2027-01-09";
  const TRIP: ShoppingTrip = {
    href: "/courses?w=2027-01-11", started: false, pantry: ["huile d'olive"],
    stores: [{ label: "Grand Frais", items: ["brocoli : 600 g", "citron : 4"] }, { label: "Picard", items: ["crevettes : 700 g"] }],
    freeze: ["400 g de filets de poulet (dimanche 17)", "700 g de rumsteck (jeudi)"],
  };
  const steps = daySteps(base(planOf(SATURDAY, false), { trip: TRIP }));
  it("à 10 h : le placard, puis un magasin par ligne, la liste repliée, et un seul bouton", () => {
    const s = at(steps, "10:00")!;
    expect(s).toMatchObject({ id: "courses", kind: "courses", title: "Fais les courses", done: "Tout est acheté", link: { label: "Ouvrir ma liste", href: TRIP.href } });
    expect(s.lines).toEqual([
      { text: "Avant de partir, vérifie ton placard : 1 produit.", how: ["huile d'olive"], list: true },
      { text: "Grand Frais : 2 articles.", how: ["brocoli : 600 g", "citron : 4"], list: true },
      { text: "Picard : 1 article.", how: ["crevettes : 700 g"], list: true },
    ]);
  });
  it("au retour : ce qui va au congélateur, un sachet par jour ; rien à congeler, pas de consigne", () => {
    expect(at(steps, "12:00")).toMatchObject({ id: "rangement", title: "Range les courses" });
    expect(lines(at(steps, "12:00"))).toEqual(["Mets au congélateur, un sachet par jour : 400 g de filets de poulet (dimanche 17), 700 g de rumsteck (jeudi).", "Le reste va au frigo et au placard."]);
    expect(daySteps(base(planOf(SATURDAY, false), { trip: { ...TRIP, freeze: [] } })).some((s) => s.id === "rangement")).toBe(false);
  });
  it("la marche attend le retour des courses ; avec le batch le même jour, elle saute", () => {
    expect(steps.filter((s) => s.kind === "marche").map((s) => s.time)).toEqual(["14:30"]);
    expect(daySteps(base(planOf("2027-01-10", false), { trip: TRIP, batch: { href: "/batch", min: 120, dishes: 3, starches: 1, span: { untilMin: 120, returns: [], totalMin: 120 } } })).some((s) => s.kind === "marche")).toBe(false);
  });
  it("une séance le matin : les courses passent après, sans mordre sur l'en-cas", () => {
    const plan = (startTime: string) => planOf(SATURDAY, false, [{ ...COURSE, startTime }]);
    expect(tripTime(plan("08:30"), "19:10")).toBe("10:00"); // finie à 9 h 45
    expect(tripTime(plan("10:30"), "19:10")).toBe("14:00");
    expect(tripTime(plan("12:30"), "19:10")).toBe("14:00"); // 10 h à 12 h : l'en-cas de 11 h 50 n'y serait plus
    expect(tripTime(plan("16:30"), "19:10")).toBe("10:00");
    // Dimanche : le supermarché ferme à 13 h.
    expect(tripTime(planOf("2027-01-10", false, [{ ...COURSE, startTime: "09:00" }]), "19:10")).toBe("11:30");
    // Retour de vacances en semaine : après le travail.
    expect(tripTime(planOf("2027-01-05", true), "19:10")).toBe("18:45");
    expect(tripTime(planOf("2027-01-06", false), "19:10")).toBe("17:30");
  });
  it("rien ne se mange pendant les courses : avant de partir, ou en rentrant", () => {
    const day = (date: string, startTime: string, dejeuner = CHILI) => show(daySteps(base(planOf(date, false, [{ ...COURSE, startTime }]), { trip: TRIP, dishes: { petit_dejeuner: FROMAGE_BLANC, dejeuner } })));
    // Dimanche, séance à 11 h : courses à 9 h, le petit-déjeuner de 9 h 30 passe avant.
    const early = day("2027-01-10", "11:00");
    expect(early.findIndex((s) => s.startsWith("8 h 30 Petit-déjeuner"))).toBeGreaterThanOrEqual(0);
    expect(early.some((s) => s.startsWith("9 h Fais les courses"))).toBe(true);
    // Dimanche, séance à 9 h : courses de 11 h 30 à 12 h 45, le déjeuner se prépare au retour.
    const late = day("2027-01-10", "09:00", COLIN);
    expect(late.filter((s) => /déjeuner|courses/i.test(s) && !/Petit/.test(s))).toEqual(["11 h 30 Fais les courses", "12 h 45 Range les courses", "13 h Prépare le déjeuner", "13 h 25 Déjeuner"]);
  });
  it("un soir de Bureau : en voiture, sur le chemin du retour, puis tout se range avant le dîner", () => {
    const schedules = { ...MEAL_SCHEDULE, office: { ...MEAL_SCHEDULE.office, diner: dinnerAfterTrip("19:10") } };
    const day = (car: boolean, today: Session[] = []) => daySteps(base(planOf("2027-01-07", true, today, { schedules, commute: car ? "voiture" : "velotaf" }), { trip: TRIP, dishes: { diner: CHILI } }));
    const steps = day(true);
    expect(lines(steps.find((s) => s.id === "trajet:aller"))).toContain("Prends la voiture : tu fais les courses en rentrant.");
    expect(steps.find((s) => s.id === "courses")).toMatchObject({ time: "18:45", title: "Fais les courses en rentrant" });
    expect(lines(steps.find((s) => s.id === "courses"))).toEqual(["Grand Frais : 2 articles.", "Picard : 1 article.", "Ton conjoint réchauffe le dîner."]);
    expect(show(steps).slice(-4, -1)).toEqual(["18 h 45 Fais les courses en rentrant", "20 h Range les courses", "20 h 15 Dîner"]);
    // Elle a gardé son vélo : aucune consigne ne la contredit, et après la piscine les courses suivent le shaker.
    expect(lines(day(false).find((s) => s.id === "trajet:aller"))).toEqual(["Ton sac est prêt au frigo depuis hier soir."]);
    const pool = day(false, [HIIT, PISCINE]);
    expect(show(pool).slice(-6, -1)).toEqual(["17 h 55 Va nager", "18 h 40 Au vestiaire, bois ton shaker", "18 h 45 Fais les courses en rentrant", "20 h Range les courses", "20 h 15 Dîner"]);
    expect(lines(pool.find((s) => s.title.startsWith("Au vestiaire")))).toEqual(["49 g de Clear Whey dans de l'eau."]);
  });
  it("liste entamée : « Finis les courses » ; la veille au soir, l'heure est dite", () => {
    expect(daySteps(base(planOf(SATURDAY, false), { trip: { ...TRIP, started: true } })).find((s) => s.id === "courses")!.title).toBe("Finis les courses");
    const friday = daySteps(base(planOf("2027-01-08", false), { tomorrow: { dishes: {}, bag: [], tripAt: "10:00" } })).at(-1)!;
    expect(friday).toMatchObject({ title: "Ta journée est finie", lines: [{ text: "Demain à 10 h : les courses. Le menu est prêt, ta liste aussi." }] });
  });
});

describe("dimanche : le batch", () => {
  const SUNDAY = "2027-01-10";
  const BATCH: BatchDay = { href: "/batch?w=2027-01-11", min: 220, dishes: 4, starches: 2, span: { untilMin: 133, returns: [{ atMin: 214, min: 5 }], totalMin: 220 } };
  it("à 14 h 30 : ce qu'il y a à faire, jusqu'à quand, et l'heure du retour en cuisine", () => {
    const s = at(daySteps(base(planOf(SUNDAY, false), { batch: BATCH })), "14:30")!;
    expect(s).toMatchObject({ id: "batch", title: "Fais le batch", done: "Tout est cuisiné", link: { label: "Commencer, une étape à la fois", href: BATCH.href } });
    expect(lines(s)).toEqual(["4 plats et 2 féculents pour la semaine.", "Tu cuisines jusqu'à 16 h 45, puis 5 min à 18 h 05."]);
  });
  it("déjà commencé : on reprend là où on en est", () => {
    const s = at(daySteps(base(planOf(SUNDAY, false), { batch: { ...BATCH, running: { n: 5, total: 17 } } })), "14:30")!;
    expect(s).toMatchObject({ title: "Fais le batch", link: { label: "Reprendre le batch" } });
    expect(lines(s)).toEqual(["Tu en es à l'étape 5 sur 17."]);
  });
  it("jamais pendant une séance, ni avant la fin des courses du même jour", () => {
    const plan = (startTime: string) => planOf(SUNDAY, false, [{ ...COURSE, startTime }]);
    expect(batchTime(plan("09:00"), BATCH)).toBe("14:30");
    expect(batchTime(plan("15:00"), BATCH)).toBe("10:00");
    expect(batchTime(planOf(SUNDAY, false), BATCH, "10:00")).toBe("14:30");
    expect(batchTime(planOf(SUNDAY, false), BATCH, "14:00")).toBe("17:00");
  });
  it("la collation garde sa consigne, à son heure ; la veille au soir, l'heure et la durée du batch sont dites", () => {
    const steps = daySteps(base(planOf(SUNDAY, false), { batch: BATCH }));
    expect(steps.filter((s) => s.id === "prise:collation")).toHaveLength(1);
    const saturday = daySteps(base(planOf("2027-01-09", false), { tomorrow: { dishes: {}, bag: [], batch: { at: "14:30", min: 155 } } })).at(-1)!;
    expect(lines(saturday)).toEqual(["Demain à 14 h 30 : le batch, 2 h 35 en cuisine."]);
  });
});

describe("batch déplacé à un autre soir", () => {
  const TUESDAY = "2027-01-05";
  const MOVED: BatchDay = { href: "/batch?w=2027-01-04", min: 150, dishes: 4, starches: 2, span: { untilMin: 120, returns: [{ atMin: 145, min: 5 }], totalMin: 150 }, moved: { time: "19:10", thaw: ["dinde hachée"] } };
  const batchOf = (over: Partial<StepsInput> = {}, plan = planOf(TUESDAY, true)) => daySteps(base(plan, { batch: MOVED, ...over }));
  it("en rentrant du bureau : la viande à décongeler d'abord, la pause dîner comptée, puis la suite", () => {
    const steps = batchOf();
    expect(at(steps, "19:10")).toMatchObject({ id: "batch", title: "Fais le batch", until: "19:30" });
    // 20 min avant le dîner, 30 min de pause.
    expect(lines(at(steps, "19:10"))).toEqual(["D'abord, décongèle au micro-ondes : dinde hachée.", "4 plats et 2 féculents pour la semaine.", "Tu cuisines jusqu'à 21 h 40, puis 5 min à 22 h 05."]);
    expect(at(steps, "20:00")).toMatchObject({ id: "batch:suite", kind: "batch", title: "Reprends le batch", until: "22:10" });
  });
  it("le sac de demain attend les boîtes ; pas fait, elle sait où toucher", () => {
    const last = batchOf().at(-1)!;
    expect(last).toMatchObject({ id: "soir", time: "22:10" });
    expect(lines(last)).toContain("Le batch n'est pas fait ? « Un imprévu ? » te donne la suite.");
    const done = batchOf({ batch: { ...MOVED, done: true } }).at(-1)!;
    expect(done.time).toBe("20:00");
    expect(lines(done).join(" ")).not.toContain("pas fait");
  });
  it("à la maison, la pause commence avec la cuisine du dîner ; au resto, il n'y en a pas", () => {
    const home = planOf("2027-01-06", false);
    const early = { ...MOVED, moved: { time: "17:30", thaw: [] } };
    const fresh = { diner: dish(9, "Crevettes sautées", { batch_cooking: false, prep_active_min: 20, lego: { starch_options: [] } }) };
    const steps = batchOf({ batch: early, dishes: fresh }, home);
    expect(steps.filter((s) => ["batch", "cuisine:diner", "prise:diner", "batch:suite"].includes(s.id)).map((s) => `${s.time} ${s.title}`)).toEqual(["17:30 Fais le batch", "19:10 Prépare le dîner", "19:30 Dîner", "20:00 Reprends le batch"]);
    expect(lines(at(steps, "17:30")).at(-1)).toBe("Tu cuisines jusqu'à 20 h 20, puis 5 min à 20 h 45.");
    expect(batchOf({ batch: early, dishes: fresh, dinnerOut: true }, home).some((s) => s.id === "batch:suite")).toBe(false);
  });
  it("la veille au soir : l'heure, et la viande congelée depuis dimanche passe au frigo", () => {
    const eve = daySteps(base(planOf("2027-01-04", true), { tomorrow: { dishes: {}, bag: [], batch: { at: "19:10", min: 120, takeOut: ["filets de poulet"] } } })).at(-1)!;
    expect(lines(eve)).toEqual(["Sors du congélateur et mets au frigo, pour le batch : filets de poulet.", "Demain à 19 h 10 : le batch, 2 h en cuisine."]);
  });
  it("d'ici là, le féculent d'une cuisson du jour cuit en même temps qu'elle, avec son poids cru", () => {
    const fresh = dish(9, "Crevettes sautées", { batch_cooking: false, prep_active_min: 10, lego: { starch_options: ["quinoa"] } });
    const raw = (date: string, slot: string) => new Map([[`${date}:${slot}`, "a_cuire"]] as const);
    const home = daySteps(base(planOf("2027-01-06", false), { dishes: { diner: fresh }, starchFrom: raw("2027-01-06", "diner") }));
    // 25 min de quinoa, plus long que le plat : on commence plus tôt.
    expect(home.find((s) => s.id === "cuisine:diner")!.time).toBe("19:05");
    expect(lines(home.find((s) => s.id === "cuisine:diner")).at(-1)).toMatch(/^En même temps, \d+ g de quinoa cuit \(à cuire : \d+ g avant cuisson, 25 min\)\.$/);
    // À table, il est cuit : la consigne ne le redit pas.
    const table = (steps: readonly Step[]) => lines(steps.find((s) => s.id === "prise:diner")).find((l) => l.startsWith("Crevettes"));
    expect(table(home)).toMatch(/^Crevettes sautées, avec \d+ g de quinoa cuit\.$/);
    // Un soir de bureau, le conjoint s'en charge.
    const office = daySteps(base(planOf(TUESDAY, true), { dishes: { diner: fresh }, starchFrom: raw(TUESDAY, "diner") }));
    expect(lines(office.find((s) => s.id === "trajet:retour"))).toEqual(["Ton conjoint finit le dîner (25 min)."]);
    expect(table(office)).toMatch(/^Crevettes sautées, avec \d+ g de quinoa cuit\.$/);
    // La boîte du bureau : la veille au soir.
    const bag = officeBagItems(planOf(TUESDAY, true), { dejeuner: fresh });
    const eve = daySteps(base(planOf("2027-01-04", false), { starchFrom: raw(TUESDAY, "dejeuner"), tomorrow: { dishes: { dejeuner: fresh }, bag } })).at(-1)!;
    expect(lines(eve).find((l) => l.startsWith("Boîte du déjeuner"))).toMatch(/^Boîte du déjeuner, 25 min : Crevettes sautées, avec \d+ g de quinoa cuit \(à cuire : \d+ g avant cuisson, 25 min\)\.$/);
  });
});

describe("mercredi : la suite du batch", () => {
  const WEDNESDAY = "2027-02-10";
  const SUITE: MidweekBatch = { href: "/batch?w=2027-02-08", min: 80, span: { untilMin: 20, returns: [{ atMin: 60, min: 20 }], totalMin: 80 }, names: ["Légumes vapeur fondants", "Poulet rôti nature"], days: ["jeudi", "vendredi"] };
  const COOKED = dish(9, "Crevettes sautées", { batch_cooking: false, prep_active_min: 20, lego: { starch_options: [] } });
  const day = (over: Partial<StepsInput> = {}) => daySteps(base(planOf(WEDNESDAY, false), { midweek: SUITE, dishes: { diner: COOKED }, ...over }));
  it("deux heures avant le dîner : ce qui se cuit, pour quels jours, jusqu'à quand, sur la page du batch", () => {
    const steps = day();
    expect(at(steps, "17:30")).toMatchObject({ id: MIDWEEK_STEP, kind: "batch", title: "Cuis la suite de la semaine", until: "18:50", done: "Tout est cuisiné", link: { label: "Commencer, une étape à la fois", href: SUITE.href } });
    expect(lines(at(steps, "17:30"))).toEqual(["Légumes vapeur fondants et poulet rôti nature, pour jeudi et vendredi.", "Tu cuisines jusqu'à 17 h 50, puis 20 min à 18 h 30."]);
    expect(at(steps, "19:10")).toMatchObject({ id: "cuisine:diner" });
    expect(steps.filter((s) => s.kind === "batch")).toHaveLength(1);
  });
  it("trop long pour finir avant le dîner : une pause, puis la suite ; commencé, on reprend là où on en est", () => {
    const long = { ...SUITE, min: 130, span: { untilMin: 130, returns: [], totalMin: 130 } };
    const steps = day({ midweek: long });
    // Le sac de demain se prépare après.
    expect(steps.filter((s) => toMinutes(s.time) >= toMinutes("17:30")).map((s) => [s.id, s.time])).toEqual([
      [MIDWEEK_STEP, "17:30"], ["cuisine:diner", "19:10"], ["prise:diner", "19:30"], [`${MIDWEEK_STEP}_suite`, "20:00"], ["soir", "20:30"],
    ]);
    expect(lines(at(steps, "17:30")).at(-1)).toBe("Tu cuisines jusqu'à 20 h 30.");
    const running = day({ midweek: { ...long, running: { n: 3, total: 6 } } });
    expect(running.filter((s) => s.kind === "batch").map((s) => [lines(s), s.link!.label])).toEqual([[["Tu en es à l'étape 3 sur 6."], "Reprendre la suite de la semaine"], [["Tu en es à l'étape 3 sur 6."], "Reprendre la suite de la semaine"]]);
    // Fini : il n'y a plus de suite après le dîner.
    expect(day({ midweek: { ...long, done: true } }).some((s) => s.id === `${MIDWEEK_STEP}_suite`)).toBe(false);
    expect(day({ midweek: long, dinnerOut: true }).some((s) => s.id === `${MIDWEEK_STEP}_suite`)).toBe(false);
  });
});

describe("ce qui sort du congélateur", () => {
  it("un plat du batch mangé le lundi ou le mardi est resté au frigo ; la viande d'une cuisson du jour, jamais", () => {
    expect(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-10"].map((d) => needsThaw(PORC, d))).toEqual([false, false, true, true]);
    expect(needsThaw(COLIN, "2027-01-04")).toBe(true);
    expect(needsThaw(POULET, "2027-01-07")).toBe(false);
  });

  it("à partir du jeudi, le sachet de féculent sort du congélateur : ses minutes à table, rien dans la boîte du bureau", () => {
    const starchFrom = new Map([["2027-01-07:dejeuner", "congelateur"], ["2027-01-07:diner", "congelateur"]] as const);
    const dishes = { dejeuner: CHILI, diner: PORC };
    const meal = (office: boolean, over: Partial<StepsInput> = {}) =>
      lines(daySteps(base(planOf("2027-01-07", office), { dishes, starchFrom, ...over })).find((s) => s.id === "prise:dejeuner")).find((l) => l.includes("Chili"));
    expect(meal(false)).toMatch(/^Chili doux de dinde, avec \d+ g de patate douce rôtie \(au congélateur : \d min au micro-ondes\)\.$/);
    expect(meal(true)).toMatch(/^Ta boîte : Chili doux de dinde, avec \d+ g de patate douce rôtie\.$/);
    expect(meal(false, { starchFrom: new Map() })).toMatch(/patate douce rôtie\.$/);
    // Un plat de placard cuit sa semoule lui-même.
    expect(meal(false, { dishes: { dejeuner: { ...CHILI, sos_kind: "placard_5min" } } })).toMatch(/patate douce rôtie\.$/);
    const bag = officeBagItems(planOf("2027-01-07", true), dishes);
    const eve = lines(daySteps(base(planOf("2027-01-06", false), { starchFrom, tomorrow: { dishes, bag } })).at(-1));
    expect(eve.find((l) => l.startsWith("Boîte du déjeuner"))).toMatch(/patate douce rôtie \(au congélateur\)\.$/);
  });

  it("après le batch, un plat changé garde le féculent déjà cuit pour ce repas ; un plat de placard ou complet a le sien", () => {
    const chili = { ...CHILI, lego: { starch_options: ["patate_douce" as const, "riz_basmati" as const] } };
    const options = (d: Parameters<typeof withBag>[0], bag?: "quinoa" | "patate_douce") => withBag(d, bag).lego.starch_options;
    expect(options(chili, "quinoa")).toEqual(["quinoa", "patate_douce", "riz_basmati"]);
    expect(withBag(chili, "patate_douce")).toBe(chili);
    expect(withBag(chili, undefined)).toBe(chili);
    for (const own of [{ sos_kind: "placard_5min" }, { starch_included: true }]) expect(options({ ...chili, ...own }, "quinoa")[0]).toBe("patate_douce");
  });

  it("un plat déjà cuit est chaud ou froid, jamais au choix ; à plusieurs, la durée vaut pour une assiette", () => {
    const shared = new Map([["2027-01-06:diner", { ingredients: [], aside: null, mine: 0.4, count: null }]]);
    const dinner = (d: StepDish, over: Partial<StepsInput> = {}) => lines(daySteps(base(planOf("2027-01-06", false), { dishes: { diner: d }, ...over })).find((s) => s.id === "prise:diner"));
    expect(dinner(CHILI)).toContain("Pour réchauffer : 2 min 30 au micro-ondes, couvert.");
    expect(dinner(CHILI, { servings: shared })).toContain("Pour réchauffer chaque assiette : 2 min 30 au micro-ondes, couvert.");
    // La fiche n'en dit rien.
    expect(dinner(PORC)).toContain("Pour réchauffer : 2 min 30 au micro-ondes, couvert.");
    expect(dinner({ ...PORC, eaten_cold: true })).toContain("Ça se mange froid.");
    // Cuisiné ce soir : rien à réchauffer.
    expect(dinner(COLIN).join(" ")).not.toMatch(/réchauffer|froid/);
  });

  it("féculent au frigo : réchauffé à part quand le plat sort de la poêle, avec l'assiette sinon", () => {
    const starchFrom = new Map([["2027-01-06:diner", "frigo"]] as const);
    const quinoa = (d: StepDish) => lines(daySteps(base(planOf("2027-01-06", false), { dishes: { diner: d }, starchFrom })).find((s) => s.id === "prise:diner")).find((l) => /patate douce|quinoa/.test(l));
    expect(quinoa(COLIN)).toMatch(/, avec \d+ g de patate douce rôtie \(au frigo : 1 min 30 au micro-ondes\)\.$/);
    expect(quinoa({ ...COLIN, eaten_cold: true })).toMatch(/patate douce rôtie\.$/);
    expect(quinoa(PORC)).toMatch(/quinoa cuit\.$/);
  });

  it("une fournée du batch au petit-déjeuner : combien en manger, la veille dans le sac comme le matin", () => {
    const muffins = dish(9, "Muffins d'omelette", { steps_md: "1. 20 min au four.\n2. Par portion : 3 muffins, 1 banane. Se mangent froids." });
    const bag = officeBagItems(planOf("2027-01-05", true), { petit_dejeuner: muffins });
    expect(lines(daySteps(base(planOf("2027-01-04", false), { tomorrow: { dishes: { petit_dejeuner: muffins }, bag } })).at(-1))[0]).toBe("Petit-déjeuner : Muffins d'omelette (3 muffins, 1 banane).");
    expect(lines(daySteps(base(planOf("2027-01-05", true), { dishes: { petit_dejeuner: muffins } })).find((s) => s.id === "prise:petit_dejeuner")).slice(0, 2)).toEqual(["Dans ton sac : Muffins d'omelette.", "3 muffins, 1 banane."]);
  });

  it("la boîte d'un plat d'assemblage se remplit froide, la veille : tout est déjà cuit", () => {
    const from = (name: string, quantity: number, slug: string) => ({ ...g(name, quantity), base: slug });
    const bowl = dish(9, "Bowl poulet, légumes rôtis et pesto", {
      batch_cooking: false, prep_active_min: 8, eaten_cold: true, ingredients: [from("poulet rôti nature", 150, "base-poulet"), from("pesto", 40, "pesto")],
      steps_md: "1. Poulet et féculent : 2 min au micro-ondes par assiette.\n2. Pesto ajouté sur l'assiette.\n3. Boîte bureau : pesto dans un petit pot à part.",
    });
    const bag = officeBagItems(planOf("2027-01-05", true), { dejeuner: bowl });
    const box = daySteps(base(planOf("2027-01-04", false), { tomorrow: { dishes: { dejeuner: bowl }, bag } })).at(-1)!.lines.find((l) => l.text.startsWith("Boîte du déjeuner"))!;
    expect(box.text).toMatch(/^Boîte du déjeuner, 3 min : Bowl poulet, légumes rôtis et pesto, avec /);
    expect(box.how).toEqual(["Il te faut : 150 g de poulet rôti nature, 40 g de pesto.", "Mets tout dans ta boîte, sans rien réchauffer.", "Pesto dans un petit pot à part."]);
  });

  it("l'accompagnement qui cuit plus longtemps que le plat donne l'heure de départ", () => {
    const omelette = dish(9, "Omelette, lentilles tièdes", { batch_cooking: false, prep_active_min: 15, temps_cuisson_autonome_min: 5, extra_tasks: [{ label: "Lentilles", appliance: "monsieur_cuisine", prep_active_min: 5, temps_cuisson_autonome_min: 30, oven_temp_c: null }], steps_md: "1. Lentilles : 30 min." });
    const cooking = daySteps(base(planOf("2027-01-06", false), { dishes: { diner: omelette } })).find((s) => s.id === "cuisine:diner")!;
    expect(cooking).toMatchObject({ time: "18:55", until: "19:30" });
    expect(lines(cooking)[0]).toBe("Omelette, lentilles tièdes : 35 min.");
  });

  it("four : allumé avant tout le reste, une seule fois ; l'Air Fry part à froid", () => {
    const how = (over: Partial<StepDish>) => daySteps(base(planOf("2027-01-06", false), { dishes: { diner: { ...COLIN, ...over } } })).find((s) => s.id === "cuisine:diner")!.lines[0]!.how!.slice(1);
    expect(how({})).toEqual(["Allume le four à 200 °C.", "Badigeonner de laque.", "Four 200 °C, 12 min."]);
    expect(how({ steps_md: "1. Allumer le four à 200 °C.\n2. Four 200 °C, 12 min." })).toEqual(["Allumer le four à 200 °C.", "Four 200 °C, 12 min."]);
    expect(how({ appliance: "air_fry", oven_temp_c: 190, steps_md: "1. Air Fry 190 °C, 10 min." })).toEqual(["Air Fry 190 °C, 10 min."]);
  });

  it("légumes surgelés au micro-ondes : les minutes suivent la quantité de ce soir-là", () => {
    const steps_md = "1. Haricots verts encore surgelés : 14 min au micro-ondes, couverts.\n2. Colin, 3 min par face.";
    const how = (beans: number) => {
      const servings = new Map([["2027-01-06:diner", { ingredients: [g("filets de colin d'Alaska", (beans * 665) / 700), g("haricots verts", beans)], aside: null, mine: null, count: null }]]);
      const diner = { ...COLIN, appliance: "poele_fonte" as const, ingredients: [g("filets de colin d'Alaska", 665), g("haricots verts", 700)], steps_md };
      return daySteps(base(planOf("2027-01-06", false), { dishes: { diner }, servings })).find((s) => s.id === "cuisine:diner")!.lines[0]!.how![1];
    };
    expect([700, 550, 300].map(how)).toEqual([14, 12, 8].map((min) => `Haricots verts encore surgelés : ${min} min au micro-ondes, couverts.`));
  });

  it("« Au bureau : … » remplace, dans le sac, la dernière étape de la maison ; les remarques ne se lisent pas", () => {
    const eggs = dish(9, "Œufs durs et skyr aux herbes", { batch_cooking: false, prep_active_min: 5, steps_md: "1. Skyr et herbes, mélangés.\n2. Œufs durs et galettes de riz à côté.\n3. Au bureau : œufs durs dans une boîte, skyr dans un petit pot.\n4. Sans gluten ni lait de vache." });
    const home = daySteps(base(planOf("2027-01-06", false), { dishes: { collation: eggs } })).find((s) => s.id === "prise:collation")!;
    expect(home.lines[0]!.how).toEqual(["Skyr et herbes, mélangés.", "Œufs durs et galettes de riz à côté."]);
    const bag = officeBagItems(planOf("2027-01-05", true), { collation: eggs });
    const packed = daySteps(base(planOf("2027-01-04", false), { tomorrow: { dishes: { collation: eggs }, bag } })).at(-1)!.lines.find((l) => l.text.startsWith("Collation"))!;
    expect(packed.how).toEqual(["Skyr et herbes, mélangés.", "Œufs durs dans une boîte, skyr dans un petit pot."]);
  });

  it("une fiche à soi qui garde un geste pour le repas : il est dit à table", () => {
    const gratin = dish(9, "Gratin maison", { appliance: "four_180", temps_cuisson_autonome_min: 25, steps_md: "Four 200 °C, 25 min.\nServir avec un trait de citron." });
    const dinner = (d: StepDish) => lines(daySteps(base(planOf("2027-01-06", false), { dishes: { diner: d } })).find((s) => s.id === "prise:diner"));
    expect(dinner(gratin)).toContain("Servir avec un trait de citron.");
    expect(dinner(PORC).join(" ")).not.toContain("Servir");
  });
});
