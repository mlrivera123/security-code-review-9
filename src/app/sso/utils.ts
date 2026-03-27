export function getRedirectUrl(url: string | null) {
  if (!url || !url.startsWith('/') || url.startsWith('//')) {
    return null;
  }

  return url;
}

export function hasTrustedReferrer() {
  if (typeof document === 'undefined' || !document.referrer) {
    return false;
  }

  try {
    return new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}
