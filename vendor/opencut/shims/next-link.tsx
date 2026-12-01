/** next/link as a plain link into the hash-routed app. */
import { type AnchorHTMLAttributes, forwardRef, type MouseEvent, type ReactNode } from 'react';
import { navigate, toPath } from '../router';

type Href = Parameters<typeof toPath>[0];

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: Href;
  replace?: boolean;
  prefetch?: boolean | null;
  scroll?: boolean;
  shallow?: boolean;
  legacyBehavior?: boolean;
  passHref?: boolean;
  children?: ReactNode;
}

const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ href, replace, prefetch: _prefetch, scroll: _scroll, shallow: _shallow, legacyBehavior: _legacy, passHref: _pass, onClick, children, ...rest }, ref) {
  const external = typeof href === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(href);
  const path = external ? '' : toPath(href);
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || external || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target === '_blank') return;
    event.preventDefault();
    navigate(path, replace);
  };
  return (
    <a ref={ref} href={external ? (href as string) : `#${path}`} {...rest} onClick={follow}>
      {children}
    </a>
  );
});

export default Link;
