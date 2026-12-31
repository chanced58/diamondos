/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { GalleryManager } from '../GalleryManager';
import { HighlightsManager } from '../HighlightsManager';
import { PublishToggle } from '../PublishToggle';

jest.mock('../actions', () => ({}));

/** "Pro" alone is a team plan, so the add-on is always named in full. */
it.each([
  ['publishing', <PublishToggle key="publish" isPublic={false} isPro={false} handle="ann" publicUrl={null} />],
  ['highlights', <HighlightsManager key="highlights" highlights={[]} isPro={false} />],
  ['the gallery', <GalleryManager key="gallery" photos={[]} isPro={false} />],
])('should name Player Pro where %s needs it', (_part, element) => {
  render(element);
  expect(screen.getByText('Player Pro required')).toBeTruthy();
});
