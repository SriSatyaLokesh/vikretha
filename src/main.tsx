import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadRuntimeConfig } from '@/lib/config';
import { App } from '@/App';
import './index.css';

async function bootstrap() {
  const config = await loadRuntimeConfig();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App config={config} />
    </StrictMode>,
  );
}

void bootstrap();
