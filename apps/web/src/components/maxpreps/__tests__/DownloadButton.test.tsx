/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DownloadButton } from '../DownloadButton';

const saved: string[] = [];
const fetchMock = jest.fn();

beforeEach(() => {
  saved.length = 0;
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  URL.createObjectURL = jest.fn(() => 'blob:file');
  URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});

const answer = (status: number, body: unknown, fileName?: string) => ({
  ok: status < 400, status, json: async () => body, blob: async () => new Blob(['x']),
  headers: { get: () => (fileName ? `attachment; filename="${fileName}"` : null) },
});
const press = () => {
  render(<DownloadButton href="/api/x">Download</DownloadButton>);
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
};

describe('DownloadButton', () => {
  it('should save the file under the name the server gave it', async () => {
    fetchMock.mockResolvedValue(answer(200, null, 'import.txt'));
    press();
    await waitFor(() => expect(saved).toEqual(['import.txt']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('should show why a download was refused instead of saving the error as a file', async () => {
    fetchMock.mockResolvedValue(answer(403, { error: "This team's plan doesn't include MaxPreps export." }));
    press();
    expect((await screen.findByRole('alert')).textContent).toBe("This team's plan doesn't include MaxPreps export.");
    expect(saved).toEqual([]);
  });

  it('should give a general message when the server or the connection fails', async () => {
    fetchMock.mockResolvedValueOnce(answer(500, { error: 'Internal error' })).mockRejectedValueOnce(new TypeError('offline'));
    press();
    const message = 'The download failed. Check your connection and try again.';
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });
});
