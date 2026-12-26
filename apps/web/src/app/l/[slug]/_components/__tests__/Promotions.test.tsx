/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { Announcements } from '../Announcements';
import { Sponsors } from '../Sponsors';

beforeEach(() => {
  window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }) as never;
});

describe('Announcements', () => {
  it('should render nothing without current items', () => {
    const { container } = render(<Announcements block={null} />);
    expect(container.innerHTML).toBe('');
    const empty = render(<Announcements block={{ display: 'constant', items: [] }} />);
    expect(empty.container.innerHTML).toBe('');
  });

  it("should keep an announcement's line breaks and show Learn more only with a link", () => {
    render(
      <Announcements
        block={{
          display: 'constant',
          items: [
            { id: 'a', title: 'Tryouts', body: 'Saturday\nBring a glove', imageUrl: null, linkUrl: 'https://league.test/tryouts' },
            { id: 'b', title: 'Rainout', body: 'Games moved', imageUrl: null, linkUrl: null },
          ],
        }}
      />,
    );
    expect(screen.getByText(/Saturday/).className).toContain('whitespace-pre-line');
    const links = screen.getAllByRole('link', { name: /Learn more/ });
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://league.test/tryouts');
  });

  it('should let a long link in an announcement break instead of leaving the card', () => {
    const url = 'https://forms.example.test/registration/spring-season-2027/players/new?division=majors';
    render(
      <Announcements block={{ display: 'constant', items: [{ id: 'a', title: 'Sign up', body: url, imageUrl: null, linkUrl: null }] }} />,
    );
    expect(screen.getByText(url).parentElement!.className).toContain('[overflow-wrap:anywhere]');
  });

  it('should show a slideshow region for slideshow display', () => {
    render(
      <Announcements
        block={{
          display: 'slideshow',
          items: [
            { id: 'a', title: 'One', body: '', imageUrl: null, linkUrl: null },
            { id: 'b', title: 'Two', body: '', imageUrl: null, linkUrl: null },
          ],
        }}
      />,
    );
    expect(screen.getByRole('region', { name: 'Announcements' }).getAttribute('aria-roledescription')).toBe('carousel');
  });
});

describe('Sponsors', () => {
  it('should render nothing without current items', () => {
    const { container } = render(<Sponsors block={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('should link a sponsor in a new tab as sponsored', () => {
    render(
      <Sponsors
        block={{
          display: 'constant',
          items: [
            { id: 'a', sponsorName: "Joe's Pizza", imageUrl: 'https://x.supabase.co/storage/v1/object/public/league-media/a.png', linkUrl: 'https://joes.test' },
            { id: 'b', sponsorName: 'Ace Hardware', imageUrl: 'https://x.supabase.co/storage/v1/object/public/league-media/b.png', linkUrl: null },
          ],
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Our sponsors' })).toBeTruthy();
    const link = screen.getByRole('link', { name: /Joe's Pizza/ });
    expect(link.getAttribute('href')).toBe('https://joes.test');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('sponsored noopener noreferrer');
    expect(screen.queryByRole('link', { name: /Ace Hardware/ })).toBeNull();
    const image = screen.getByAltText('Ace Hardware');
    expect(image.className).toContain('object-contain');
  });
});
