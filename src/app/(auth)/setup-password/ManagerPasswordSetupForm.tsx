'use client';

import { useEffect, useState, useTransition } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { completeManagerPasswordSetupAction } from '@/server/actions/passwordSetupActions';

export default function ManagerPasswordSetupForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    window.history.replaceState(null, '', '/setup-password');
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    startTransition(async () => {
      const result = await completeManagerPasswordSetupAction({ token, password, confirmation });
      if ('username' in result && result.username) setUsername(result.username);
      else setError(result.error || 'Setup kata sandi gagal.');
    });
  }

  return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
    <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      {username ? <>
        <div><p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Setup selesai</p><h1 className="mt-1 text-xl font-bold text-slate-900">Akun Manager siap digunakan</h1><p className="mt-2 text-sm text-slate-600">Username login: <strong>{username}</strong>. Tautan ini sudah tidak dapat digunakan lagi.</p></div>
        <Link href="/login" className="block rounded-lg bg-[#0066B3] px-4 py-2.5 text-center text-sm font-semibold text-white">Lanjut ke Login</Link>
      </> : <>
        <div><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Setup akun aman</p><h1 className="mt-1 text-xl font-bold text-slate-900">Buat kata sandi Manager</h1><p className="mt-2 text-sm text-slate-600">Buat kata sandi pribadi minimal 8 karakter. Tautan ini hanya dapat digunakan sekali dan kedaluwarsa dalam 72 jam.</p></div>
        <label className="block text-sm font-medium text-slate-700">Kata sandi baru<input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
        <label className="block text-sm font-medium text-slate-700">Ulangi kata sandi<input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button disabled={pending} className="w-full rounded-lg bg-[#0066B3] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{pending ? 'Menyimpan…' : 'Simpan kata sandi'}</button>
      </>}
    </form>
  </main>;
}
