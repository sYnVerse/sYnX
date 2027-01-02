import { useEffect } from 'react';
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router';
import type { Route } from './+types/root';
import { authMiddleware } from '@synx/backend/services/auth-context.server';
import { RouteErrorBoundary } from '~/components/RouteErrorBoundary';
import { SOFTWARE_APPLICATION_JSON_LD, buildDefaultMeta } from '~/lib/seo';
import { tryRecoverFromChunkError } from '~/utils/lazyWithRetry';
import { DEFAULT_WEB_THEME } from './features/list/christmas-theme';

import tailwindStyles from './tailwind.css?url';

export const middleware: Route.MiddlewareFunction[] = [authMiddleware];

export const meta: Route.MetaFunction = () => buildDefaultMeta();

export const links: Route.LinksFunction = () => [
  { rel: 'stylesheet', href: tailwindStyles },
  { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
  { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
  { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' },
  { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/favicon-16x16.png' },
  { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
  { rel: 'mask-icon', href: '/safari-pinned-tab.svg', color: '#10B981' },
  { rel: 'manifest', href: '/manifest.webmanifest' },
];

const THEME_INIT_SCRIPT =
  '(function(){var s=document.currentScript;var d=s&&s.getAttribute("data-default-theme");var r=function(t){if(t==="system"){try{return window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"pastel":"midnight";}catch(e){return"midnight";}}return t;};try{var t=r(localStorage.getItem("synx_theme")||d);if(t)document.documentElement.setAttribute("data-theme",t);}catch(e){var f=r(d);if(f)document.documentElement.setAttribute("data-theme",f);}})();';

const JSON_LD_STRING = JSON.stringify(SOFTWARE_APPLICATION_JSON_LD);

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#0B1021" />
        <script
          data-default-theme={DEFAULT_WEB_THEME}
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON_LD_STRING }} />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  useEffect(() => {
    const handlePreloadError = (event: Event) => {
      const payload = 'payload' in event ? event.payload : undefined;
      if (tryRecoverFromChunkError(payload)) {
        event.preventDefault();
      }
    };
    window.addEventListener('vite:preloadError', handlePreloadError);
    return () => {
      window.removeEventListener('vite:preloadError', handlePreloadError);
    };
  }, []);

  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="root" preset="root" />;
}
