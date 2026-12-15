/** Persian (۰-۹) and Arabic-Indic (٠-٩) digits to Latin. */
export function toLatinDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function normalizePasscodeInput(raw: string): string {
  return toLatinDigits(raw.trim());
}