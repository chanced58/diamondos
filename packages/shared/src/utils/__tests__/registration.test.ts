import {
  ageOn,
  checkAnswers,
  eligibleLeagueIds,
  questionsForLeague,
  type RegistrationQuestion,
} from '../registration';

const q = (over: Partial<RegistrationQuestion>): RegistrationQuestion => ({
  id: 'q1', label: 'Shirt size', helpText: null, kind: 'short_text', options: [], required: false, leagueIds: null, ...over,
});

describe('ageOn', () => {
  it('should count the birthday on the as-of date as a full year', () => {
    expect(ageOn('2016-05-01', '2026-05-01')).toBe(10);
    expect(ageOn('2016-05-02', '2026-05-01')).toBe(9);
  });
  it('should age a leap-day child on March 1 in a common year', () => {
    expect(ageOn('2016-02-29', '2027-02-28')).toBe(10);
    expect(ageOn('2016-02-29', '2027-03-01')).toBe(11);
  });
});

describe('eligibleLeagueIds', () => {
  it('should offer only leagues whose inclusive range holds the age, and every league with no range', () => {
    const leagues = [
      { leagueId: '8U', ageMin: 7, ageMax: 8 },
      { leagueId: '10U', ageMin: 9, ageMax: 10 },
      { leagueId: 'any', ageMin: null, ageMax: null },
    ];
    expect(eligibleLeagueIds('2016-05-01', '2026-05-01', leagues)).toEqual(['10U', 'any']);
  });
  it('should treat a single null bound as open', () => {
    const leagues = [{ leagueId: 'a', ageMin: 11, ageMax: null }, { leagueId: 'b', ageMin: null, ageMax: 9 }];
    expect(eligibleLeagueIds('2016-05-01', '2026-05-01', leagues)).toEqual([]);
    expect(eligibleLeagueIds('2018-05-01', '2026-05-01', leagues)).toEqual(['b']);
  });
});

describe('questionsForLeague', () => {
  it('should ask a question with leagueIds null of every league and a scoped one only of its leagues', () => {
    const all = q({ id: 'all' });
    const scoped = q({ id: 'scoped', leagueIds: ['L1'] });
    expect(questionsForLeague([all, scoped], 'L1').map((x) => x.id)).toEqual(['all', 'scoped']);
    expect(questionsForLeague([all, scoped], 'L2').map((x) => x.id)).toEqual(['all']);
  });
});

describe('checkAnswers', () => {
  it('should refuse a missing required answer, a choice outside the options, and ignore answers to unknown questions', () => {
    const required = q({ required: true });
    expect(checkAnswers([required], {})).toEqual({ ok: false, error: 'Answer "Shirt size".' });
    expect(checkAnswers([required], { q1: '   ' })).toEqual({ ok: false, error: 'Answer "Shirt size".' });
    const choice = q({ kind: 'single_choice', options: ['S', 'M'], required: true });
    expect(checkAnswers([choice], { q1: 'XL' })).toEqual({
      ok: false,
      error: 'Choose one of the listed options for "Shirt size".',
    });
    expect(checkAnswers([q({})], { other: 'x' })).toEqual({ ok: true, answers: [] });
  });
  it('should store each answer with the label it was answered under', () => {
    const result = checkAnswers([q({ id: 'a', label: 'Allergies' })], { a: '  peanuts ' });
    expect(result).toEqual({ ok: true, answers: [{ questionId: 'a', label: 'Allergies', value: 'peanuts' }] });
  });
  it('should drop empty optional answers', () => {
    expect(checkAnswers([q({})], { q1: '' })).toEqual({ ok: true, answers: [] });
  });
  it('should accept yes_no booleans only, and false counts as an answer', () => {
    const yn = q({ kind: 'yes_no', required: true });
    expect(checkAnswers([yn], { q1: false })).toEqual({
      ok: true,
      answers: [{ questionId: 'q1', label: 'Shirt size', value: false }],
    });
    expect(checkAnswers([yn], { q1: 'yes' }).ok).toBe(false);
  });
  it('should require multi_choice values to all be listed options', () => {
    const multi = q({ kind: 'multi_choice', options: ['A', 'B', 'C'], required: true });
    expect(checkAnswers([multi], { q1: ['C', 'A'] })).toEqual({
      ok: true,
      answers: [{ questionId: 'q1', label: 'Shirt size', value: ['A', 'C'] }],
    });
    expect(checkAnswers([multi], { q1: ['A', 'Z'] }).ok).toBe(false);
    expect(checkAnswers([multi], { q1: [] }).ok).toBe(false);
  });
});
