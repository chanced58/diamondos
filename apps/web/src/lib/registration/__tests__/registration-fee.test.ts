import { feeLabel, formatFee } from '../registration-fee';

describe('registration fees', () => {
  it('should format an amount with cents', () => {
    expect(formatFee(7500)).toBe('$75.00');
    expect(formatFee(7550)).toBe('$75.50');
  });

  it('should label no fee set, a $0 fee and an amount', () => {
    expect(feeLabel(null)).toBe('Fee to be announced');
    expect(feeLabel(0)).toBe('No fee');
    expect(feeLabel(2500)).toBe('$25.00');
  });
});
