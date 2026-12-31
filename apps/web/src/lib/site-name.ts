/** The site settings row may still contain an earlier app name during rollout. */
export function currentSiteName(name: string): string {
  if (/^(?:diamond\s*os|baseball\s*coaches(?:\s*app)?)$/i.test(name.trim())) return 'InningLink';
  return name;
}
