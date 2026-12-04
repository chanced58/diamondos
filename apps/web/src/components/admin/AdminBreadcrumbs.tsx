import type { JSX } from 'react';
import Link from 'next/link';

export interface AdminBreadcrumbItem {
  label: string;
  href?: string;
}

const PLATFORM_ADMIN: AdminBreadcrumbItem = { label: 'Platform Admin', href: '/admin' };

/**
 * The trail above a platform admin page: always starts at Platform Admin
 * (`/admin`), then `items` in order. The last crumb is the current page and is
 * never a link.
 */
export function AdminBreadcrumbs({ items }: { items: AdminBreadcrumbItem[] }): JSX.Element {
  const crumbs = [PLATFORM_ADMIN, ...items];
  return (
    <nav aria-label="Breadcrumb" className="mb-3">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm">
        {crumbs.map((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          return (
            <li key={`${index}-${crumb.label}`} className="flex items-center gap-1.5">
              {index > 0 && (
                <span aria-hidden="true" className="text-gray-300">
                  &rsaquo;
                </span>
              )}
              {isLast || !crumb.href ? (
                <span aria-current={isLast ? 'page' : undefined} className={isLast ? 'text-gray-900 font-medium' : 'text-gray-500'}>
                  {crumb.label}
                </span>
              ) : (
                <Link href={crumb.href} className="text-brand-700 hover:underline">
                  {crumb.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
