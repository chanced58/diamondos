import { Alert } from 'react-native';
import { confirmAiSharing } from '../confirm-ai-sharing';

afterEach(() => {
  jest.restoreAllMocks();
});

it.each(['plan', 'summary', 'scouting'] as const)(
  'should leave %s data unsent when the user cancels or dismisses the dialog',
  (tool) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const generate = jest.fn();
    confirmAiSharing(tool, generate);
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons, options] = alert.mock.calls[0]!;
    expect(title).toContain('Anthropic (Claude)');
    expect(message).toContain('permission to share');
    expect(message).toContain('medical or other sensitive details');
    expect(buttons).toHaveLength(2);
    const cancel = buttons?.find((button) => button.style === 'cancel');
    expect(cancel?.text).toBe('Cancel');
    cancel?.onPress?.();
    options?.onDismiss?.();
    expect(generate).not.toHaveBeenCalled();
  },
);
