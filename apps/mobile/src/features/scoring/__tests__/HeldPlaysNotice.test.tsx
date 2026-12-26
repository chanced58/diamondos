import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { HeldPlaysNotice } from '../HeldPlaysNotice';
import { describeImportHold } from '../../../sync/import-hold';

describe('HeldPlaysNotice', () => {
  it('should show the import hold label and explain it when tapped', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    render(<HeldPlaysNotice hold={describeImportHold(3)} />);
    fireEvent.press(screen.getByText('3 plays waiting · game imported from GameChanger'));
    expect(alert).toHaveBeenCalledWith(
      'Plays waiting to upload',
      'These plays upload if a coach removes the GameChanger import on the web.',
    );
  });

  it('should render nothing without a hold', () => {
    render(<HeldPlaysNotice hold={null} />);
    expect(screen.toJSON()).toBeNull();
  });
});
