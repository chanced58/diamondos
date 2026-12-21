/** A name safe in a file or folder name: lowercase words joined by hyphens. */
export function fileSlug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'team';
}
