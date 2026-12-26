import { z } from 'zod';
import { ORGANIZATION_HOME_SECTIONS } from '../utils/organization-home-layout';

const uuid = z.string().uuid();
const name = z.string().trim().min(2, 'Name must be at least 2 characters').max(80);
const email = z.string().trim().toLowerCase().email();
const personName = z.string().trim().max(100).optional();

/** http(s) only, so a stored logo can never be a `javascript:` or `data:` URL. */
const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => /^https?:\/\//i.test(value), 'Logo must be an http(s) URL');

export const organizationIdInputSchema = z.object({ organizationId: uuid });
export type OrganizationIdInput = z.infer<typeof organizationIdInputSchema>;

const stateCode = z
  .string()
  .trim()
  .length(2, 'State must be 2 letters')
  .regex(/^[A-Za-z]{2}$/, 'State must be 2 letters');

/** Two letters, or '' / null to clear it (both read as null). */
const clearableStateCode = z
  .union([z.literal(''), stateCode, z.null()])
  .transform((value) => (value ? value : null));

export const createOrganizationInputSchema = z.object({
  name,
  stateCode: stateCode.optional(),
  adminEmail: email,
  adminFirstName: personName,
  adminLastName: personName,
});
export type CreateOrganizationInput = z.infer<typeof createOrganizationInputSchema>;

export const updateOrganizationInputSchema = z.object({
  organizationId: uuid,
  name,
  stateCode: clearableStateCode.optional(),
  logoUrl: httpUrl.nullable().optional(),
});
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationInputSchema>;

export const createOrganizationLeagueInputSchema = z.object({ organizationId: uuid, name, schedulesGames: z.boolean().default(false) });
export type CreateOrganizationLeagueInput = z.infer<typeof createOrganizationLeagueInputSchema>;

export const addOrganizationAdminInputSchema = z.object({
  organizationId: uuid,
  email,
  firstName: personName,
  lastName: personName,
});
export type AddOrganizationAdminInput = z.infer<typeof addOrganizationAdminInputSchema>;

export const removeOrganizationAdminInputSchema = z.object({
  organizationId: uuid,
  staffId: uuid,
});
export type RemoveOrganizationAdminInput = z.infer<typeof removeOrganizationAdminInputSchema>;

/** `organizationId: null` moves the league into a new organization of its own. */
export const moveLeagueInputSchema = z.object({ leagueId: uuid, organizationId: uuid.nullable() });
export type MoveLeagueInput = z.infer<typeof moveLeagueInputSchema>;

/** Hide a league from (or show it on) its organization's home page. */
export const setOrganizationLeagueHiddenInputSchema = z.object({
  organizationId: uuid,
  leagueId: uuid,
  hidden: z.boolean(),
});

const homeSections = z.array(z.enum(ORGANIZATION_HOME_SECTIONS)).max(ORGANIZATION_HOME_SECTIONS.length);

/** Where the home page's sections sit: every section exactly once across the two columns. */
export const saveOrganizationHomeLayoutInputSchema = z.object({
  organizationId: uuid,
  layout: z.object({ main: homeSections, side: homeSections }).refine(
    ({ main, side }) =>
      main.length + side.length === ORGANIZATION_HOME_SECTIONS.length &&
      new Set([...main, ...side]).size === ORGANIZATION_HOME_SECTIONS.length,
    'Every section must be placed exactly once',
  ),
});
export type SaveOrganizationHomeLayoutInput = z.infer<typeof saveOrganizationHomeLayoutInputSchema>;

export type OrganizationOverview = {
  organization: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    stateCode: string | null;
    /** A one-league automatic organization: no home page. */
    autoCreated: boolean;
  };
  leagues: Array<{
    id: string;
    name: string;
    slug: string | null;
    leagueType: string | null;
    currentSeason: string | null;
    setupCompleted: boolean;
    schedulesGames: boolean;
    teamCount: number;
  }>;
  admins: Array<{
    staffId: string;
    userId: string;
    name: string;
    email: string | null;
    isSelf: boolean;
  }>;
};
