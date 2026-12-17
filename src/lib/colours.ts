// A product's colours, and how a cart line splits its quantity between them.
// A split is kept as text, such as "Red × 2, White × 1", so it can travel with the order.
export const MAX_COLOURS = 12;
const MAX_NAME = 30;
const MAX_SPLIT = 200;

export type ColourCount = { colour: string; count: number };

// Reads what the owner typed, such as "Red, White". The error is "" when it is fine.
export function readColours(text: string): { colours: string[]; error: string } {
  const colours = text.split(",").map((colour) => colour.trim().replace(/\s+/g, " ")).filter(Boolean);
  let error = "";
  if (colours.length > MAX_COLOURS) error = `Use ${MAX_COLOURS} colours or fewer.`;
  else if (colours.some((colour) => colour.length > MAX_NAME || /[×\p{Cc}]/u.test(colour))) {
    error = `Each colour must be ${MAX_NAME} letters or fewer, with commas between them.`;
  } else if (new Set(colours.map((colour) => colour.toLowerCase())).size !== colours.length) {
    error = "The same colour is listed twice.";
  }
  return { colours, error };
}

export function parseSplit(value: unknown): ColourCount[] {
  if (typeof value !== "string") return [];
  const parts = value.split(", ").map((part) => /^([^×,]+) × ([1-9]\d{0,9})$/u.exec(part));
  return parts.every((part) => part !== null)
    ? parts.map((part) => ({ colour: part[1], count: Number(part[2]) }))
    : [];
}

export function splitTotal(split: ColourCount[]) {
  return split.reduce((total, { count }) => total + count, 0);
}

// Sets how many of one colour there are; none takes it off.
export function setColour(split: ColourCount[], colour: string, count: number): ColourCount[] {
  const known = split.some((entry) => entry.colour === colour);
  const next = known
    ? split.map((entry) => (entry.colour === colour ? { colour, count } : entry))
    : [...split, { colour, count }];
  return next.filter((entry) => entry.count > 0);
}

export function formatSplit(split: ColourCount[]) {
  const text = split.map(({ colour, count }) => `${colour} × ${count}`).join(", ");
  if (text.length > MAX_SPLIT) throw new Error("That is too many colours for one order. Please choose fewer.");
  return text;
}

// Says what is wrong with a cart line's colours, or "" when every piece has one.
export function splitProblem(colours: string[], value: unknown, quantity: number) {
  const split = parseSplit(value);
  if (split.some(({ colour }) => !colours.includes(colour))) {
    return "a colour you chose is no longer available. Choose again in your cart.";
  }
  if (new Set(split.map(({ colour }) => colour)).size !== split.length || splitTotal(split) !== quantity) {
    return "choose a colour for each piece in your cart.";
  }
  return "";
}
