import {
  INCORRECT_PASSWORD_MESSAGE,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  newPasswordProblem,
  passwordSignInErrorMessage,
  setPasswordErrorMessage,
} from '../password';

describe('newPasswordProblem', () => {
  it('should accept a long enough password typed the same twice', () => {
    expect(newPasswordProblem('correct horse', 'correct horse')).toBeNull();
  });

  it('should accept a password of exactly the minimum length', () => {
    const exact = 'a'.repeat(MIN_PASSWORD_LENGTH);
    expect(newPasswordProblem(exact, exact)).toBeNull();
  });

  it('should refuse a password shorter than the minimum', () => {
    const short = 'a'.repeat(MIN_PASSWORD_LENGTH - 1);
    expect(newPasswordProblem(short, short)).toMatch(/at least 8/);
  });

  it('should refuse a password longer than bcrypt reads, counting bytes not characters', () => {
    const emoji = '⚾'.repeat(25); // 3 bytes each = 75 bytes
    expect(newPasswordProblem('🧢'.repeat(18), '🧢'.repeat(18))).toBeNull(); // 4 bytes each = 72
    expect(newPasswordProblem(emoji, emoji)).toMatch(/at most 72/);
    const exact = 'a'.repeat(MAX_PASSWORD_LENGTH);
    expect(newPasswordProblem(exact, exact)).toBeNull();
  });

  it('should refuse a password of only spaces', () => {
    expect(newPasswordProblem('          ', '          ')).toMatch(/only spaces/);
  });

  it('should refuse when the confirmation differs', () => {
    expect(newPasswordProblem('correct horse', 'correct hors')).toMatch(/don’t match/);
  });
});

describe('passwordSignInErrorMessage', () => {
  it('should say the email or password is wrong for invalid credentials', () => {
    expect(passwordSignInErrorMessage({ code: 'invalid_credentials', status: 400 })).toBe(
      INCORRECT_PASSWORD_MESSAGE,
    );
  });

  it('should treat a 429 or the security-purposes message as a rate limit', () => {
    expect(passwordSignInErrorMessage({ status: 429 })).toMatch(/Too many attempts/);
    expect(
      passwordSignInErrorMessage({ message: 'For security purposes, you can only request this after 30 seconds.' }),
    ).toMatch(/Too many attempts/);
  });

  it('should point an unconfirmed email to the email link', () => {
    expect(passwordSignInErrorMessage({ code: 'email_not_confirmed', status: 400 })).toMatch(/email link/);
  });

  it('should not blame the password for another 400', () => {
    expect(passwordSignInErrorMessage({ code: 'validation_failed', status: 400 })).toBe(
      'Sign-in failed. Please try again.',
    );
    expect(passwordSignInErrorMessage({ status: 400, message: 'Invalid login credentials' })).toBe(
      INCORRECT_PASSWORD_MESSAGE,
    );
  });

  it('should fall back to a generic message for anything else', () => {
    expect(passwordSignInErrorMessage({ status: 500, message: 'boom' })).toBe('Sign-in failed. Please try again.');
  });
});

describe('setPasswordErrorMessage', () => {
  it('should explain a weak or reused password', () => {
    expect(setPasswordErrorMessage({ code: 'weak_password' })).toMatch(/stronger/);
    expect(setPasswordErrorMessage({ code: 'same_password' })).toMatch(/already your password/);
  });

  it('should ask for a fresh sign-in when Supabase wants reauthentication', () => {
    expect(setPasswordErrorMessage({ code: 'reauthentication_needed' })).toMatch(/sign in again/);
  });

  it('should not echo raw server text', () => {
    expect(setPasswordErrorMessage({ status: 500, message: 'internal detail' })).not.toMatch(/internal/);
  });
});
