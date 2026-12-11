import type { RegistrationQuestion } from '@baseball/shared';
import { registrationsCsv } from '../registration-csv';
import type { RegistrationRow } from '@/lib/services/registration/registration-review';

const row = (over: Partial<RegistrationRow> = {}): RegistrationRow => ({
  id: 'r1',
  status: 'pending',
  waitlisted: false,
  paid: true,
  paidMarkedAt: null,
  paidMarkedByName: null,
  firstName: 'Ann',
  lastName: 'Lee',
  dateOfBirth: '2016-05-01',
  age: 10,
  gender: 'female',
  parent: { firstName: 'Pat', lastName: 'Lee', email: 'p@x.co', phone: '555' },
  emergency: { name: 'Sam', phone: '556' },
  answers: [],
  submittedAt: '2027-01-01T00:00:00Z',
  updatedAt: 'u',
  playerId: null,
  adminNote: null,
  possibleDuplicate: false,
  candidates: [],
  ...over,
});

const q = (id: string, label: string, kind: RegistrationQuestion['kind'] = 'short_text'): RegistrationQuestion => ({
  id,
  label,
  helpText: null,
  kind,
  options: [],
  required: false,
  leagueIds: null,
});

const HEADER =
  'Status,Waitlisted,Paid,First name,Last name,Birthdate,Age,Gender,Parent first name,Parent last name,Parent email,Parent phone,Emergency contact,Emergency phone,Submitted';

describe('registrationsCsv', () => {
  it('writes the header row then a column per question', () => {
    const csv = registrationsCsv([], [q('a', 'Shirt size'), q('b', 'Allergies')]);
    expect(csv).toBe(`${HEADER},Shirt size,Allergies`);
  });

  it('writes yes/no flags and a row per registration', () => {
    const lines = registrationsCsv([row()], []).split('\n');
    expect(lines[1]).toBe('pending,No,Yes,Ann,Lee,2016-05-01,10,female,Pat,Lee,p@x.co,555,Sam,556,2027-01-01T00:00:00Z');
  });

  it('quotes values with commas, quotes and newlines', () => {
    const csv = registrationsCsv([row({ firstName: 'A,b', lastName: 'say "hi"', adminNote: null, emergency: { name: 'x\ny', phone: '1' } })], []);
    expect(csv).toContain('"A,b","say ""hi"""');
    expect(csv).toContain('"x\ny"');
  });

  it('joins multi-choice answers, writes Yes/No and matches by id then label', () => {
    const questions = [q('m', 'Days', 'multi_choice'), q('y', 'Photos', 'yes_no'), q('new-id', 'Notes')];
    const csv = registrationsCsv(
      [
        row({
          answers: [
            { questionId: 'm', label: 'Days', value: ['Mon', 'Wed'] },
            { questionId: 'y', label: 'Photos', value: false },
            { questionId: 'old-id', label: 'Notes', value: 'hello' },
          ],
        }),
      ],
      questions,
    );
    expect(csv.split('\n')[1].endsWith(',Mon; Wed,No,hello')).toBe(true);
  });

  it('leaves an unanswered question blank', () => {
    expect(registrationsCsv([row()], [q('a', 'X')]).split('\n')[1].endsWith('2027-01-01T00:00:00Z,')).toBe(true);
  });

  it.each([' =1+1', '\t=1+1', '\tplain', '  @cmd'])('prefixes %j, a formula after whitespace or a leading tab, with an apostrophe', (value) => {
    const csv = registrationsCsv([row({ answers: [{ questionId: 'a', label: 'X', value }] })], [q('a', 'X')]);
    expect(csv.split('\n')[1].endsWith(`,'${value}`)).toBe(true);
  });

  it('keeps a quoted formula answer as literal text, apostrophe inside the quotes', () => {
    const value = '=HYPERLINK("https://example.com","Open")';
    const csv = registrationsCsv([row({ answers: [{ questionId: 'a', label: 'X', value }] })], [q('a', 'X')]);
    expect(csv.split('\n')[1].endsWith(`,"'=HYPERLINK(""https://example.com"",""Open"")"`)).toBe(true);
  });

  it.each(['=1+1', '+1', '-1', '@cmd'])('prefixes %s with an apostrophe', (value) => {
    const csv = registrationsCsv([row({ firstName: value })], []);
    expect(csv.split('\n')[1]).toContain(`,'${value},`);
  });
});
