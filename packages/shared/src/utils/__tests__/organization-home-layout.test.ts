import {
  DEFAULT_ORGANIZATION_HOME_LAYOUT,
  moveHomeSection,
  organizationHomeLayout,
  visibleHomeColumns,
  type OrganizationHomeLayout,
  type OrganizationHomeSection,
} from '../organization-home-layout';
import { saveOrganizationHomeLayoutInputSchema } from '../../validation/organization';

const split: OrganizationHomeLayout = { main: ['register', 'announcements', 'leagues'], side: ['sponsors'] };
const ORG_ID = '22222222-2222-4222-8222-222222222222';

describe('organizationHomeLayout', () => {
  it.each([null, undefined, 'main', 3, [], {}, { main: 'leagues' }])('should read %p as the default order in one column', (raw) => {
    expect(organizationHomeLayout(raw)).toEqual({ main: ['register', 'announcements', 'leagues', 'sponsors'], side: [] });
  });

  it('should keep a saved layout', () => {
    expect(organizationHomeLayout(split)).toEqual(split);
  });

  it('should drop unknown and repeated sections and add missing ones to the end of the main column', () => {
    expect(organizationHomeLayout({ main: ['leagues', 'banner', 'leagues'], side: ['sponsors', 'leagues', 4] })).toEqual({
      main: ['leagues', 'register', 'announcements'],
      side: ['sponsors'],
    });
  });

  it('should never hand out the shared default itself', () => {
    organizationHomeLayout(null).main.pop();
    expect(organizationHomeLayout(null)).toEqual(DEFAULT_ORGANIZATION_HOME_LAYOUT);
    expect(DEFAULT_ORGANIZATION_HOME_LAYOUT.main).toHaveLength(4);
  });
});

describe('moveHomeSection', () => {
  it('should move a section up and down within its column', () => {
    expect(moveHomeSection(split, 'leagues', 'up').main).toEqual(['register', 'leagues', 'announcements']);
    expect(moveHomeSection(split, 'register', 'down').main).toEqual(['announcements', 'register', 'leagues']);
  });

  it('should leave the layout alone at the edges and when already in the column', () => {
    expect(moveHomeSection(split, 'register', 'up')).toEqual(split);
    expect(moveHomeSection(split, 'sponsors', 'down')).toEqual(split);
    expect(moveHomeSection(split, 'sponsors', 'side')).toEqual(split);
  });

  it('should move a section to the end of the other column', () => {
    expect(moveHomeSection(split, 'announcements', 'side')).toEqual({ main: ['register', 'leagues'], side: ['sponsors', 'announcements'] });
    expect(moveHomeSection(split, 'sponsors', 'main')).toEqual({ main: ['register', 'announcements', 'leagues', 'sponsors'], side: [] });
  });
});

describe('visibleHomeColumns', () => {
  const shown = (...sections: OrganizationHomeSection[]) => new Set(sections);

  it('should keep only the sections with something to show', () => {
    expect(visibleHomeColumns(split, shown('leagues', 'sponsors'))).toEqual({ main: ['leagues'], side: ['sponsors'] });
  });

  it('should leave no side column when nothing in it shows', () => {
    expect(visibleHomeColumns(split, shown('leagues'))).toEqual({ main: ['leagues'], side: [] });
  });

  it('should give the side column the full width when nothing in the main column shows', () => {
    expect(visibleHomeColumns({ main: ['register'], side: ['leagues', 'sponsors', 'announcements'] }, shown('leagues', 'sponsors'))).toEqual({
      main: ['leagues', 'sponsors'],
      side: [],
    });
  });
});

describe('saveOrganizationHomeLayoutInputSchema', () => {
  const parse = (layout: unknown) => saveOrganizationHomeLayoutInputSchema.safeParse({ organizationId: ORG_ID, layout }).success;

  it('should accept every section exactly once', () => {
    expect(parse(split)).toBe(true);
    expect(parse({ main: [], side: ['sponsors', 'leagues', 'register', 'announcements'] })).toBe(true);
  });

  it('should refuse a missing, repeated or unknown section', () => {
    expect(parse({ main: ['register', 'announcements', 'leagues'], side: [] })).toBe(false);
    expect(parse({ main: ['register', 'announcements', 'leagues', 'sponsors'], side: ['sponsors'] })).toBe(false);
    expect(parse({ main: ['register', 'announcements', 'leagues'], side: ['banner'] })).toBe(false);
  });
});
