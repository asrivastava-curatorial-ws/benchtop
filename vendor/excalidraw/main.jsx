/* Excalidraw on its own page: the drawing is kept in this page's storage between visits, and
   the library's own menu opens and saves .excalidraw files, PNG and SVG on this computer. */
import { Excalidraw, MainMenu } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';

const KEY = 'benchtop-excalidraw';

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && Array.isArray(saved.elements)) return { elements: saved.elements, appState: { ...saved.appState, collaborators: new Map() } };
  } catch {
    /* storage unavailable or damaged: start empty */
  }
  return null;
}

let timer = 0;
function save(elements, appState) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      const { viewBackgroundColor, gridSize, theme, zoom, scrollX, scrollY } = appState;
      localStorage.setItem(KEY, JSON.stringify({ elements, appState: { viewBackgroundColor, gridSize, theme, zoom, scrollX, scrollY } }));
    } catch {
      /* storage full or unavailable */
    }
  }, 400);
}

function App() {
  const initialData = useMemo(load, []);
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return (
    <div style={{ height: '100%' }}>
      <Excalidraw initialData={initialData} onChange={save} theme={dark ? 'dark' : 'light'} UIOptions={{ canvasActions: { loadScene: true, saveToActiveFile: true, export: { saveFileToDisk: true } } }}>
        <MainMenu>
          <MainMenu.DefaultItems.LoadScene />
          <MainMenu.DefaultItems.SaveToActiveFile />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
document.body.setAttribute('data-ready', 'true');
