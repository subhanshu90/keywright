import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import * as Tooltip from '@radix-ui/react-tooltip';
import './index.css';
import App from './App';
import { CrashScreen } from './ui/CrashScreen';
import { useStore } from './state/store';

// installed app / offline use (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`); });
}

// development only: the store on window, for poking at the app from the console
if (import.meta.env.DEV) (window as unknown as { __store: typeof useStore }).__store = useStore;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <Tooltip.Provider>
        <CrashScreen><App /></CrashScreen>
      </Tooltip.Provider>
    </MotionConfig>
  </StrictMode>,
);
