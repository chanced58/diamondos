import { sendRegistrationConfirmation } from '../registration-email';

const send = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn().mockImplementation(() => ({ emails: { send } })) }));

const base = {
  to: 'p@x.co',
  replyTo: 'org@x.co',
  organizationName: 'Org',
  seasonName: 'Spring',
  players: [
    { playerName: '<b>Sam</b> Lee', leagueName: 'Minors', feeCents: 8500, paymentInstructions: 'Venmo @org', waitlisted: false },
    { playerName: 'Kim Lee', leagueName: 'Majors', feeCents: 9000, paymentInstructions: null, waitlisted: true },
    { playerName: 'Al Lee', leagueName: 'Minors', feeCents: 1500, paymentInstructions: 'Venmo @org', waitlisted: false },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  send.mockResolvedValue({ error: null });
  process.env.RESEND_API_KEY = 're_test';
});
afterAll(() => {
  delete process.env.RESEND_API_KEY;
});

describe('sendRegistrationConfirmation', () => {
  it('skips the send without RESEND_API_KEY', async () => {
    delete process.env.RESEND_API_KEY;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await sendRegistrationConfirmation(base);
    expect(send).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('escapes names, formats fees, totals them and replies to the organization', async () => {
    await sendRegistrationConfirmation(base);
    const sent = send.mock.calls[0][0];
    expect(sent.from).toBe('InningLink <noreply@inninglink.com>');
    expect(sent.replyTo).toBe('org@x.co');
    expect(sent.html).toContain('&lt;b&gt;Sam&lt;/b&gt; Lee');
    expect(sent.html).not.toContain('<b>Sam');
    expect(sent.text).toContain('Fee: $85.00');
    expect(sent.text).toContain('Total due: $100.00');
    expect(sent.text.match(/Venmo @org/g)).toHaveLength(1);
  });

  it('says Waitlist for a waitlisted player and leaves them out of the total', async () => {
    await sendRegistrationConfirmation(base);
    const sent = send.mock.calls[0][0];
    expect(sent.text).toMatch(/Kim Lee[^\n]*\n\s+Waitlist/);
    expect(sent.text).not.toContain('$90.00');
  });

  it('words a fee not set and a $0 fee as the form does, with no total due', async () => {
    await sendRegistrationConfirmation({
      ...base,
      players: [
        { playerName: 'Sam Lee', leagueName: 'Minors', feeCents: null, paymentInstructions: null, waitlisted: false },
        { playerName: 'Al Lee', leagueName: 'Majors', feeCents: 0, paymentInstructions: null, waitlisted: false },
      ],
    });
    const sent = send.mock.calls[0][0];
    expect(sent.text).toMatch(/Sam Lee[^\n]*\n\s+Fee to be announced/);
    expect(sent.text).toMatch(/Al Lee[^\n]*\n\s+No fee/);
    expect(sent.text).not.toContain('Total due');
  });

  it('throws when the send fails', async () => {
    send.mockResolvedValue({ error: { message: 'nope' } });
    await expect(sendRegistrationConfirmation(base)).rejects.toThrow('nope');
  });
});
