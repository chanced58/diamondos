import { fieldDisplayName } from '../playing-field';

describe('fieldDisplayName', () => {
  it('should join the park and field names with an en dash', () => {
    expect(fieldDisplayName({ name: 'Field 2', parkName: 'Riverside Park' })).toBe(
      'Riverside Park – Field 2',
    );
  });

  it('should show only the field name without a park', () => {
    expect(fieldDisplayName({ name: 'Field 2' })).toBe('Field 2');
    expect(fieldDisplayName({ name: 'Field 2', parkName: null })).toBe('Field 2');
    expect(fieldDisplayName({ name: 'Field 2', parkName: '  ' })).toBe('Field 2');
  });
});
