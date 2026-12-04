import { renderToStaticMarkup } from 'react-dom/server';
import { AdminBreadcrumbs } from '../AdminBreadcrumbs';

function render(items: Array<{ label: string; href?: string }>): string {
  return renderToStaticMarkup(<AdminBreadcrumbs items={items} />);
}

function linkTo(href: string, label: string): RegExp {
  return new RegExp(`<a[^>]*href="${href}"[^>]*>${label}</a>`);
}

describe('AdminBreadcrumbs', () => {
  // Platform Admin › Organizations › Metro Baseball
  const html = render([
    { label: 'Organizations', href: '/admin/organizations' },
    { label: 'Metro Baseball', href: '/admin/organizations/org-1' },
  ]);

  it('should start with Platform Admin linking to /admin', () => {
    expect(html).toMatch(linkTo('/admin', 'Platform Admin'));
    expect(html.indexOf('Platform Admin')).toBeLessThan(html.indexOf('Organizations'));
  });

  it('should link a middle item to its href', () => {
    expect(html).toMatch(linkTo('/admin/organizations', 'Organizations'));
  });

  it('should render the last item as plain text marked as the current page', () => {
    expect(html).toMatch(/<span[^>]*aria-current="page"[^>]*>Metro Baseball<\/span>/);
    expect(html).not.toContain('href="/admin/organizations/org-1"');
  });

  it('should be a labeled breadcrumb navigation', () => {
    expect(html).toMatch(/^<nav[^>]*aria-label="Breadcrumb"/);
  });

  it('should mark Platform Admin as the current page when there are no other items', () => {
    const only = render([]);
    expect(only).toMatch(/<span[^>]*aria-current="page"[^>]*>Platform Admin<\/span>/);
    expect(only).not.toContain('<a');
  });

  it('should escape labels rather than render them as markup', () => {
    expect(render([{ label: '<b>Eagles</b>' }])).toContain('&lt;b&gt;Eagles&lt;/b&gt;');
  });
});
