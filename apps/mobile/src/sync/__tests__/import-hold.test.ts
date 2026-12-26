import { describeImportHold } from '../import-hold';

describe('describeImportHold', () => {
  it('should be null when nothing is held', () => {
    expect(describeImportHold(0)).toBeNull();
  });
  it('should name the plays and the way out', () => {
    expect(describeImportHold(3)).toEqual({
      label: '3 plays waiting · game imported from GameChanger',
      explanation: 'These plays upload if a coach removes the GameChanger import on the web.',
    });
    expect(describeImportHold(1)?.label).toBe('1 play waiting · game imported from GameChanger');
  });
});
