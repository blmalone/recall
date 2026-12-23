import { convertKg, type Settings, type Weight } from "./types";

// Keep the original measurement when changing display units. The form's
// rounding should never rewrite a height or body weight on an unrelated save.
const rounded = (n: number) => String(Math.round(n * 100) / 100);
export function fields(settings: Settings, unit: Weight = settings.weight) {
  const { heightCm, weightKg } = settings;
  const inches = heightCm ? Number(rounded(heightCm / 2.54)) : 0;
  return {
    mass: weightKg ? rounded(convertKg(weightKg, unit)) : "",
    height: heightCm ? rounded(heightCm) : "",
    feet: inches ? String(Math.floor(inches / 12)) : "",
    inches: inches ? rounded(inches % 12) : "",
  };
}
export function measurements(
  values: ReturnType<typeof fields>,
  unit: Weight,
  previous: Settings,
) {
  const old = fields(previous, unit);
  const heightChanged =
    unit === "kg"
      ? values.height !== old.height
      : values.feet !== old.feet || values.inches !== old.inches;
  const cm =
    unit === "kg"
      ? Number(values.height)
      : (Number(values.feet) * 12 + Number(values.inches)) * 2.54;
  const kg = Number(values.mass) * (unit === "kg" ? 1 : 0.45359237);
  return {
    heightCm: heightChanged ? cm || undefined : previous.heightCm,
    weightKg: values.mass !== old.mass ? kg || undefined : previous.weightKg,
  };
}
export function profileText(s: Settings) {
  const v = fields(s);
  return [
    s.heightCm
      ? s.weight === "lb"
        ? `${v.feet}′${v.inches}″`
        : `${v.height} cm`
      : "",
    s.weightKg ? `${v.mass} ${s.weight}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
