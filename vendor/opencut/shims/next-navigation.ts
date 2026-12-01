/** next/navigation for the hash-routed standalone app. */
import { useMemo } from 'react';
import { navigate, refresh, toPath, useHref } from '../router';

export function useRouter() {
  return useMemo(
    () => ({
      push: (href: string) => navigate(href),
      replace: (href: string) => navigate(href, true),
      back: () => history.back(),
      forward: () => history.forward(),
      refresh,
      prefetch: () => undefined,
    }),
    [],
  );
}

export function usePathname(): string {
  return useHref().path;
}

export function useSearchParams(): URLSearchParams {
  const { search } = useHref();
  return useMemo(() => new URLSearchParams(search), [search]);
}

/** The editor's page is /editor/<project_id>. */
export function useParams(): Record<string, string> {
  const { path } = useHref();
  const match = /^\/editor\/([^/]+)/.exec(path);
  return match ? { project_id: decodeURIComponent(match[1] as string) } : {};
}

export function redirect(href: string): never {
  navigate(toPath(href), true);
  throw new Error(`Redirected to ${href}`);
}

export function notFound(): never {
  throw new Error('Not found');
}
