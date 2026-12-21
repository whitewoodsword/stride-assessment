export type Unit = "metric" | "imperial";
export const massUnit = (unit: Unit) => (unit === "imperial" ? "lb" : "kg");
const pound = 2.20462262185;
const round = (value: number, digits = 1) => Number(value.toFixed(digits));
export const displayMass = (kg: number, unit: Unit) =>
  unit === "metric" ? kg : round(kg * pound);
export function difference(kg: number, target: number, unit: Unit) {
  const delta = round(target - kg);
  if (!delta) return "Maintain " + displayMass(kg, unit) + " " + massUnit(unit);
  return (
    (delta < 0 ? "Lose " : "Gain ") +
    displayMass(Math.abs(delta), unit) +
    " " +
    massUnit(unit) +
    " · " +
    ((Math.abs(delta) * 100) / kg).toFixed(2) +
    "% of current weight"
  );
}
export function decimal(input: string, precision: number) {
  const raw = input.trim().replace(",", ".");
  if (
    !/^\d+(\.\d+)?$/.test(raw) ||
    (raw.split(".")[1]?.length ?? 0) > precision
  )
    return undefined;
  return Number(raw);
}
export function asKg(input: string, unit: Unit, original?: number) {
  const value = decimal(input, 1);
  if (value === undefined || unit === "metric") return value;
  if (original !== undefined && value === displayMass(original, unit))
    return original;
  return round(value / pound);
}
export function heightFields(cm?: number) {
  if (cm === undefined) return { height: "", feet: "", inches: "" };
  const inches = Math.round(cm / 2.54);
  return {
    height: String(cm),
    feet: String(Math.floor(inches / 12)),
    inches: String(inches % 12),
  };
}
export function asCm(
  input: ReturnType<typeof heightFields>,
  unit: Unit,
  original?: number,
) {
  if (unit === "metric") return decimal(input.height, 2);
  const feet = decimal(input.feet, 0),
    inches = decimal(input.inches, 0);
  if (feet === undefined || inches === undefined || inches > 11)
    return undefined;
  const total = feet * 12 + inches;
  if (original !== undefined && Math.round(original / 2.54) === total)
    return original;
  return round(total * 2.54, 2);
}
