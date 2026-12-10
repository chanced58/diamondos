/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { GalleryManager } from '../GalleryManager';

jest.mock('../actions', () => ({
  uploadGalleryPhotoAction: jest.fn(),
  deleteGalleryPhotoAction: jest.fn(),
}));

const OWNER = '55555555-5555-4555-8555-555555555555';

describe('GalleryManager', () => {
  // A server component can pass only data to this client component, never a function. Not Pro, so no
  // upload form: React 18 in jsdom warns on a function form action.
  it('should render each photo from its public URL given as data', () => {
    render(
      <GalleryManager
        isPro={false}
        photos={[
          {
            id: '88888888-8888-4888-8888-888888888888',
            userId: OWNER,
            storagePath: `${OWNER}/gallery/1.png`,
            caption: 'Opening day',
            sortOrder: 0,
            createdAt: '2026-12-01T00:00:00Z',
            publicUrl: 'https://cdn.example/player-media/1.png',
          },
        ]}
      />,
    );
    expect(screen.getByAltText('Opening day').getAttribute('src')).toBe('https://cdn.example/player-media/1.png');
  });
});
