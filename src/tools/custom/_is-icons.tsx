/** Signs for the tools of the Image Studio, drawn on 20 by 20. */
import type { ComponentChildren } from 'preact';

const SIGNS: Record<string, ComponentChildren> = {
  move: <path d="M10 2v16M2 10h16M10 2 7.5 4.5M10 2l2.5 2.5M10 18l-2.5-2.5M10 18l2.5-2.5M2 10l2.5-2.5M2 10l2.5 2.5M18 10l-2.5-2.5M18 10l-2.5 2.5" />,
  marquee: <rect x="3" y="4" width="14" height="12" stroke-dasharray="2.6 2.2" />,
  lasso: <path d="M6 14.5C3.5 13 2.5 11 3 8.5 4 5 8 3 12 3.5s6 3 5 6-5.5 5-10 4.8M6 14.5c-1.6.3-2 1.5-1 2.3s2.3.2 2-1.2-1-1.1-1-1.1Z" />,
  quick: (
    <>
      <path d="M12 11 16.5 3.5 9 9.5M12 11 9 9.5M9 9.5c-2 .3-2 2-3.5 3 2 .8 5 .3 6.5-1.5" />
      <path d="M3 16.5h11" stroke-dasharray="2 2" />
    </>
  ),
  wand: <path d="M3.5 16.5 11 9M12.5 3v3M12.5 10v2.5M8 7.5h2.5M15 7.5h2.5M9.5 4.5 11 6M15.5 4.5 14 6M15.5 10.5 14 9" />,
  crop: <path d="M5.5 2v12.5H18M2 5.5h12.5V18" />,
  pick: <path d="M12 5.5 14.5 8M11 4.5l4.5 4.5M13 6.5l2-2.5c1-1.2 3 .8 1.8 1.8L14.5 8 7 15.5l-3.5 1 1-3.5L12 5.5" />,
  ruler: <path d="M2.5 13.5 13.5 2.5l4 4-11 11zM5.5 10.5l1.5 1.5M8 8l2.2 2.2M10.5 5.5 12 7" />,
  brush: <path d="M17 3c-4 2-7 5-9 8.5L10 13.5C13.5 11.5 16 8 17 3ZM7.5 12c-2.5 0-2.5 3-5 4.5 3 1 6.5.5 7-2.5" />,
  pencil: <path d="M3 17l1-4L14 3l3 3L7 16zM12.5 4.5l3 3" />,
  eraser: <path d="M8 16.5h9M4 11.5 11 4.5l5 5-7 7H7z M7.5 8l5 5" />,
  clone: <path d="M7.5 9.5C7 7 7.5 3 10 3s3 4 2.5 6.5M4 14v-2c0-1.5 1-2.5 2.5-2.5h7c1.5 0 2.5 1 2.5 2.5v2zM4 17h12" />,
  spot: (
    <>
      <path d="M5.5 14.5a3.5 3.5 0 0 1 0-5l4-4a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0Z" />
      <path d="M8.5 9.5h.01M11 9.5h.01M9.8 8.2h.01M9.8 11h.01" stroke-width="1.8" />
      <circle cx="4.5" cy="4.5" r="2" stroke-dasharray="1.4 1.2" />
    </>
  ),
  heal: <path d="M5.5 14.5a3.5 3.5 0 0 1 0-5l4-4a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0ZM7.5 7.5l5 5M8.5 10h.01M11.5 10h.01" />,
  redeye: (
    <>
      <path d="M2 10c3-5 13-5 16 0-3 5-13 5-16 0Z" />
      <circle cx="10" cy="10" r="2.3" />
      <path d="M15 14.5v3M13.5 16h3" />
    </>
  ),
  history: <path d="M4 10a6.5 6.5 0 1 1 2 4.7M4 10 2 8M4 10l2-2M10.5 6.5v4l2.5 1.5" />,
  gradient: (
    <>
      <rect x="3" y="4" width="14" height="12" />
      <path d="M6 4v12M8.5 4v12M12 4v12" stroke-width="1" />
    </>
  ),
  bucket: <path d="M8 3l7.5 7.5-6 6L2.5 9.5zM8 3 6 1.5M3 10h12M17 13c1 1.5 1.5 2.3 1.5 3a1.5 1.5 0 0 1-3 0c0-.7.5-1.5 1.5-3Z" />,
  focus: <path d="M10 2.5c3 4 5 6.5 5 9.5a5 5 0 0 1-10 0c0-3 2-5.5 5-9.5ZM7.5 12a2.5 2.5 0 0 0 2.5 2.5" />,
  smudge: <path d="M9 17V9.5L7 7.5c-1-1 .3-2.3 1.3-1.5L11 8.5l4 1.5v7M4 4c2-1.5 4-1.5 6 0s4 1.5 6 0" />,
  warp: <path d="M3 4c4 2 10-2 14 0M3 10c3 0 3.5-3 7-3s4 3 7 3M3 16c4-2 10 2 14 0M5 3v14M15 3v14" stroke-width="1.3" />,
  tone: <path d="M12.5 7.5a4.5 4.5 0 1 1-6.3 6.3L3 17M9.5 10.5a4.5 4.5 0 0 0 0 0M10 3a4.5 4.5 0 0 0-4.5 5" />,
  recolour: (
    <>
      <circle cx="7.5" cy="7.5" r="4.5" />
      <circle cx="12.5" cy="12.5" r="4.5" />
    </>
  ),
  pen: <path d="M4 16l2-7 6-3 3 3-3 6zM4 16l4.5-4.5M12 6l2-2 3 3-2 2" />,
  text: <path d="M4 6V4h12v2M10 4v12.5M7.5 16.5h5" />,
  shape: (
    <>
      <rect x="2.5" y="7.5" width="9.5" height="9.5" />
      <circle cx="12.5" cy="7.5" r="5" />
    </>
  ),
  hand: (
    <path d="M6 10V5.5a1.2 1.2 0 0 1 2.4 0V9M8.4 9V4a1.2 1.2 0 0 1 2.4 0v5M10.8 9V4.7a1.2 1.2 0 0 1 2.4 0V10M13.2 10V6.8a1.2 1.2 0 0 1 2.4 0V12c0 3.5-2 5.5-5 5.5-2.5 0-3.7-1-5-3.2L3.7 11.5c-.7-1.2.9-2.2 1.8-1.1L6 11.2" />
  ),
  zoom: <path d="M8.5 14a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM12.5 12.5 17.5 17.5M8.5 6v5M6 8.5h5" />,
  eye: (
    <>
      <path d="M2 10c3-5 13-5 16 0-3 5-13 5-16 0Z" />
      <circle cx="10" cy="10" r="2.3" />
    </>
  ),
  hidden: <path d="M2 10c3-5 13-5 16 0-3 5-13 5-16 0ZM3.5 16.5l13-13" />,
  lock: <path d="M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 6 0V9" />,
  plus: <path d="M10 4v12M4 10h12" />,
  folder: <path d="M2.5 5h5l1.5 2h8.5v9h-15z" />,
  mask: (
    <>
      <rect x="2.5" y="4" width="15" height="12" />
      <circle cx="10" cy="10" r="3.3" />
    </>
  ),
  adjust: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 3.5v13M10 6h5M10 8.5h6.3M10 11h6.3M10 13.5h5" stroke-width="1.2" />
    </>
  ),
  effects: <path d="M8 16.5c1.5 0 2-1 2.3-2.5L12 6c.4-2 1-3 2.5-3 .7 0 1.2.3 1.5.8M7.5 8.5h6" />,
  bin: <path d="M4 6h12M8 6V4h4v2M5.5 6l1 11h7l1-11M8.5 9v5M11.5 9v5" />,
  copy: <path d="M7 7h9.5v9.5H7zM4 13V3.5h9.5" />,
  play: <path d="M6 4l10 6-10 6z" />,
  stop: <path d="M5 5h10v10H5z" />,
  record: <circle cx="10" cy="10" r="5.5" />,
  up: <path d="M10 16V5M5.5 9.5 10 5l4.5 4.5" />,
  down: <path d="M10 4v11M5.5 10.5 10 15l4.5-4.5" />,
};
export const Sign = ({ name, size = 18, solid }: { name: string; size?: number; solid?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill={solid ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {SIGNS[name]}
  </svg>
);
