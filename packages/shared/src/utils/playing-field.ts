/** A field's label in pickers and lists: "Riverside Park – Field 2", or just the field name. */
export function fieldDisplayName(field: { name: string; parkName?: string | null }): string {
  const parkName = field.parkName?.trim();
  return parkName ? `${parkName} – ${field.name}` : field.name;
}
