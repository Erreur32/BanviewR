// Must run before any zod schema is parsed, see zodConfig.ts
import './zodConfig.ts';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n.ts';
import './index.css';
import { queryClient, router } from './router.tsx';
import { applyTheme, storedTheme } from './theme.ts';

// Before the first render, so the page never flashes the default colors
applyTheme(storedTheme());

// biome-ignore lint/style/noNonNullAssertion: #root is in index.html
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
