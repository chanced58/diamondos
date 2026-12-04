import { redirect } from 'next/navigation';

/** Teams are listed under their leagues' organizations, or under Independent teams. */
export default function PlatformAdminTeamsPage(): never {
  redirect('/admin/organizations');
}
