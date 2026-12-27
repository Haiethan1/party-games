import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './index.css';
import { installErrorReporting } from './lib/report.js';
import { applyTheme, loadTheme } from './lib/settings.js';

installErrorReporting();
applyTheme(loadTheme());

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
