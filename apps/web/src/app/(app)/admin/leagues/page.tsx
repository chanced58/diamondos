import { redirect } from 'next/navigation';

/** Leagues are listed under their organizations. */
export default function PlatformAdminLeaguesPage(): never {
  redirect('/admin/organizations');
}
