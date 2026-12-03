import type { Metadata } from 'next';
import ManagerPasswordSetupForm from './ManagerPasswordSetupForm';

export const metadata: Metadata = {
  title: 'Setup Kata Sandi Manager',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function ManagerPasswordSetupPage({ searchParams }: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) return <main className="mx-auto mt-24 max-w-md rounded-xl border bg-white p-6 text-sm text-slate-700">Tautan setup tidak tersedia. Minta Admin membuat tautan setup yang baru.</main>;
  return <ManagerPasswordSetupForm token={token} />;
}
