'use client';
import { Loading } from '@umami/react-zen';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { setClientAuthToken } from '@/lib/client';

export function SSOPage() {
  const router = useRouter();
  const search = useSearchParams();
  const url = search.get('url');
  const token = search.get('token');

  useEffect(() => {
    if (token) {
      setClientAuthToken(token);

      // Only allow same-origin relative paths to prevent open redirect
      const safe = url && /^\/(?!\/)/.test(url) ? url : '/';

      router.push(safe);
    }
  }, [router, url, token]);

  return <Loading placement="absolute" />;
}
