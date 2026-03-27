'use client';
import { Loading } from '@umami/react-zen';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { setClientAuthToken } from '@/lib/client';
import { getRedirectUrl, hasTrustedReferrer } from './utils';

export function SSOPage() {
  const router = useRouter();
  const search = useSearchParams();
  const url = getRedirectUrl(search.get('url'));
  const token = search.get('token');

  useEffect(() => {
    if (url && token && hasTrustedReferrer()) {
      setClientAuthToken(token);

      router.push(url);
      return;
    }

    router.replace('/login');
  }, [router, url, token]);

  return <Loading placement="absolute" />;
}
