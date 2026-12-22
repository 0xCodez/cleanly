import '@fontsource-variable/onest';
import '@fontsource-variable/unbounded';
import '@fontsource-variable/jetbrains-mono';
import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { setLanguage } from '../shared/i18n';
import { initialLanguage, initialTheme } from './state';

// set before the first paint so the window never flashes the wrong theme
document.documentElement.dataset.theme = initialTheme();
const language = initialLanguage();
setLanguage(language);
document.documentElement.lang = language;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
