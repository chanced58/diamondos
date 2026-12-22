import { TEAM_MASCOT_MAX_LENGTH, teamMascotSchema } from '../team-branding';

describe('teamMascotSchema', () => {
  it('should tidy spaces and line breaks', () => {
    expect(teamMascotSchema.parse('  Fighting \n Huskies ')).toBe('Fighting Huskies');
  });

  it('should read a blank mascot as none', () => {
    expect(teamMascotSchema.parse('   ')).toBeNull();
  });

  it('should refuse a mascot over the limit', () => {
    expect(teamMascotSchema.safeParse('x'.repeat(TEAM_MASCOT_MAX_LENGTH)).success).toBe(true);
    expect(teamMascotSchema.safeParse('x'.repeat(TEAM_MASCOT_MAX_LENGTH + 1)).success).toBe(false);
  });
});
