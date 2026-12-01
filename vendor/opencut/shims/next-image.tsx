/** next/image as a plain picture; site-absolute paths are read from the app's own folder. */
import { type CSSProperties, forwardRef, type ImgHTMLAttributes } from 'react';

type Source = string | { src: string; width?: number; height?: number };

export interface ImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: Source;
  fill?: boolean;
  priority?: boolean;
  unoptimized?: boolean;
  quality?: number | string;
  placeholder?: string;
  blurDataURL?: string;
  loader?: unknown;
  overrideSrc?: string;
}

export function appUrl(src: string): string {
  return src.startsWith('/') && !src.startsWith('//') ? `./${src.slice(1)}` : src;
}

const Image = forwardRef<HTMLImageElement, ImageProps>(function Image(
  { src, fill, priority, unoptimized: _unoptimized, quality: _quality, placeholder: _placeholder, blurDataURL: _blur, loader: _loader, overrideSrc: _override, style, loading, ...rest },
  ref,
) {
  const raw = typeof src === 'string' ? src : src.src;
  const filled: CSSProperties | undefined = fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%' } : undefined;
  return <img ref={ref} src={appUrl(raw)} loading={priority ? 'eager' : (loading ?? 'lazy')} decoding="async" style={{ ...filled, ...style }} {...rest} />;
});

export default Image;
