import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './index.css';
import { installErrorReporting } from './lib/report.js';
import {
  applyReadableCards,
  applyReducedMotion,
  applyTheme,
  installReducedMotionListener,
  loadReadableCards,
  loadReducedMotion,
  loadTheme,
} from './lib/settings.js';

installErrorReporting();
applyTheme(loadTheme());
applyReducedMotion(loadReducedMotion());
installReducedMotionListener();
applyReadableCards(loadReadableCards());

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
