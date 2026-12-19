import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import PasswordScreen from '../password';

const mockUpdateUser = jest.fn();

jest.mock('../../../../src/lib/supabase', () => ({
  getSupabaseClient: () => ({ auth: { updateUser: (...args: unknown[]) => mockUpdateUser(...args) } }),
}));

beforeEach(() => jest.clearAllMocks());

function fill(password: string, confirmation = password) {
  fireEvent.changeText(screen.getByLabelText('New password'), password);
  fireEvent.changeText(screen.getByLabelText('Confirm new password'), confirmation);
  fireEvent.press(screen.getByText('Save password'));
}

describe('Password screen', () => {
  it('saves a valid password through Supabase Auth', async () => {
    mockUpdateUser.mockResolvedValue({ data: {}, error: null });
    render(<PasswordScreen />);
    fill('correct horse');
    expect(await screen.findByText(/Password saved/)).toBeTruthy();
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'correct horse' });
  });

  it('refuses mismatched passwords without calling Supabase', () => {
    render(<PasswordScreen />);
    fill('correct horse', 'correct hors');
    expect(screen.getByText(/don’t match/)).toBeTruthy();
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('explains a password Supabase calls weak', async () => {
    mockUpdateUser.mockResolvedValue({ data: {}, error: { code: 'weak_password', status: 422, message: 'weak' } });
    render(<PasswordScreen />);
    fill('password123');
    await waitFor(() => expect(screen.getByText(/stronger/)).toBeTruthy());
  });
});
