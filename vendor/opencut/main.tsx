/**
 * Benchtop's page for OpenCut Classic: its projects list and its editor, without the Next.js
 * server.  Projects and media are kept in this app's storage on this computer.
 */
import './env';
import './files';
import './offline';
import '../src/app/globals.css';
import { ThemeProvider } from 'next-themes';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Editor from '@/app/editor/[project_id]/page';
import Projects from '@/app/projects/page';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useHref } from './router';

function App() {
  const { path } = useHref();
  return path.startsWith('/editor/') ? <Editor key={path} /> : <Projects />;
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="dark" disableTransitionOnChange>
      <TooltipProvider>
        <Toaster />
        <App />
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>,
);
