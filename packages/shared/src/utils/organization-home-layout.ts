/**
 * Where each section of an organization's public home page sits: a main column
 * and a narrower side column, each in order. The name and logo header is not a
 * section; it always stays on top. See OrganizationHome in CLAUDE.md.
 */

export const ORGANIZATION_HOME_SECTIONS = ['register', 'announcements', 'leagues', 'sponsors'] as const;
export type OrganizationHomeSection = (typeof ORGANIZATION_HOME_SECTIONS)[number];

export interface OrganizationHomeLayout {
  main: OrganizationHomeSection[];
  side: OrganizationHomeSection[];
}

/** Up or down within a column, or to the end of the named column. */
export type HomeSectionMove = 'up' | 'down' | 'main' | 'side';

/** One column, in the order the page had before layouts could be changed. */
export const DEFAULT_ORGANIZATION_HOME_LAYOUT: Readonly<OrganizationHomeLayout> = {
  main: [...ORGANIZATION_HOME_SECTIONS],
  side: [],
};

function isHomeSection(value: unknown): value is OrganizationHomeSection {
  return (ORGANIZATION_HOME_SECTIONS as readonly unknown[]).includes(value);
}

/**
 * A stored layout, read safely: unknown and repeated sections are dropped, and
 * a section it doesn't place goes to the end of the main column, so a section
 * added later never disappears from a page saved before it.
 */
export function organizationHomeLayout(raw: unknown): OrganizationHomeLayout {
  const stored = (typeof raw === 'object' && raw !== null ? raw : {}) as { main?: unknown; side?: unknown };
  const placed = new Set<OrganizationHomeSection>();
  const readColumn = (column: unknown): OrganizationHomeSection[] =>
    (Array.isArray(column) ? column : []).filter((section): section is OrganizationHomeSection => {
      if (!isHomeSection(section) || placed.has(section)) return false;
      placed.add(section);
      return true;
    });
  const main = readColumn(stored.main);
  const side = readColumn(stored.side);
  return { main: [...main, ...ORGANIZATION_HOME_SECTIONS.filter((section) => !placed.has(section))], side };
}

/** The layout after one move; unchanged at a column's edge or when already in the named column. */
export function moveHomeSection(
  layout: OrganizationHomeLayout,
  section: OrganizationHomeSection,
  move: HomeSectionMove,
): OrganizationHomeLayout {
  const from = layout.main.includes(section) ? 'main' : 'side';
  if (move === 'main' || move === 'side') {
    if (move === from) return layout;
    const rest = layout[from].filter((other) => other !== section);
    const target = [...layout[move], section];
    return move === 'main' ? { main: target, side: rest } : { main: rest, side: target };
  }
  const column = [...layout[from]];
  const index = column.indexOf(section);
  const next = move === 'up' ? index - 1 : index + 1;
  if (index < 0 || next < 0 || next >= column.length) return layout;
  [column[index], column[next]] = [column[next], column[index]];
  return { ...layout, [from]: column };
}

/**
 * The columns to draw, with only the sections that have something to show. When
 * the main column would be empty, the side column's sections take its place, so
 * no empty column is ever drawn.
 */
export function visibleHomeColumns(
  layout: OrganizationHomeLayout,
  shown: ReadonlySet<OrganizationHomeSection>,
): OrganizationHomeLayout {
  const main = layout.main.filter((section) => shown.has(section));
  const side = layout.side.filter((section) => shown.has(section));
  return main.length === 0 ? { main: side, side: [] } : { main, side };
}
