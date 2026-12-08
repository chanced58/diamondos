import { billingDetails } from '../billing-details';

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe('billingDetails', () => {
  it('should send the Player Pro add-on and its grace days for a team plan', () => {
    expect(billingDetails(form({ includesPlayerPro: 'on', playerProGraceDays: '45' }), 'team')).toMatchObject({
      includesPlayerPro: true,
      playerProGraceDays: 45,
    });
  });

  it('should keep the typed grace days when the add-on is unchecked', () => {
    expect(billingDetails(form({ playerProGraceDays: '45' }), 'league')).toMatchObject({
      includesPlayerPro: false,
      playerProGraceDays: 45,
    });
  });

  it('should pass a non-number grace on so validation refuses it', () => {
    expect(billingDetails(form({ includesPlayerPro: 'on', playerProGraceDays: '-3' }), 'organization').playerProGraceDays).toBe(-3);
  });

  it('should leave the Player Pro fields out of a player plan', () => {
    const details = billingDetails(form({ includesPlayerPro: 'on', playerProGraceDays: '45' }), 'player');
    expect(details).not.toHaveProperty('includesPlayerPro');
    expect(details).not.toHaveProperty('playerProGraceDays');
  });

  it('should send the billing fields, clearing blank ones', () => {
    expect(billingDetails(form({ notes: ' hi ', monthlyPriceDollars: '12.50', billingContactName: '' }), 'team')).toMatchObject({
      notes: 'hi',
      monthlyPriceCents: 1250,
      billingContactName: null,
    });
  });
});
