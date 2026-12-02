import { redirect } from 'next/navigation';

interface PageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function ManagerJadwalOperatorPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const key of ['year', 'month', 'plan', 'shift']) {
    const value = params[key];
    if (typeof value === 'string') query.set(key, value);
  }
  redirect(`/manager/schedules${query.size ? `?${query.toString()}` : ''}`);
}
