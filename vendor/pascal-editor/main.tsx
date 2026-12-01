/**
 * Benchtop's host for Pascal Editor: the standalone app's pages and storage, without its
 * Next.js server, so the editor runs from files and keeps projects on this computer.
 */
import './env';
import './styles.css';
import './bootstrap';
import { addCollection, type IconifyJSON } from '@iconify/react';
import { createI18n, defaultI18n, PascalI18nProvider } from '@pascal-app/core';
import { registerBundledLocales } from '@pascal-app/editor/locales';
import { StrictMode, useEffect, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { loadArtifacts } from './artifact-store';
import { Home } from './home';
import { installLocalApi } from './local-api';
import { Project } from './project';
import { useHref } from './router';
// The icons the editor names, taken from the @iconify-json sets at build time; Iconify would fetch them from its API.
import icons from './iconify-icons.json';

installLocalApi();
for (const set of icons as IconifyJSON[]) addCollection(set);
registerBundledLocales();

function App() {
  const i18n = useMemo(() => createI18n({ locale: 'en' }), []);
  useEffect(() => defaultI18n.subscribeLocale((next) => i18n.setLocale(next)), [i18n]);
  useEffect(() => {
    const sync = () => {
      document.documentElement.lang = i18n.getLocale();
    };
    sync();
    return i18n.subscribe(sync);
  }, [i18n]);
  const { path } = useHref();
  const project = /^\/project\/([^/]+)/.exec(path);
  return <PascalI18nProvider i18n={i18n}>{project ? <Project id={decodeURIComponent(project[1] as string)} /> : <Home />}</PascalI18nProvider>;
}

void loadArtifacts().finally(() => {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
