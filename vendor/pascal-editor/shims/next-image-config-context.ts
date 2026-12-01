/** next/dist/shared/lib/image-config-context.shared-runtime */
import { createContext } from 'react';
import type { ImageConfigComplete } from './next-image-config';

export const ImageConfigContext = createContext<ImageConfigComplete | null>(null);
