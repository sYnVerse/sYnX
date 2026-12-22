import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";
import type { Route } from "./+types/root";
import { authMiddleware } from "@synx/backend/services/auth-context.server";
import { RouteErrorBoundary } from "~/components/RouteErrorBoundary";
import {
  SOFTWARE_APPLICATION_JSON_LD,
  buildDefaultMeta,
} from "~/lib/seo";
import { DEFAULT_WEB_THEME } from "./features/list/christmas-theme";

import "./tailwind.css";

export const middleware: Route.MiddlewareFunction[] = [authMiddleware];

export const meta: Route.MetaFunction = () => buildDefaultMeta();

export const links: Route.LinksFunction = () => [
  { rel: "manifest", href: "/manifest.webmanifest" },
  { rel: "icon", type: "image/png", href: "/favicon.png" },
  { rel: "apple-touch-icon", href: "/icon-192.png" },
];

const THEME_INIT_SCRIPT =
  '(function(){var s=document.currentScript;var d=s&&s.getAttribute("data-default-theme");try{var t=localStorage.getItem("synx_theme")||d;if(t)document.documentElement.setAttribute("data-theme",t);}catch(e){if(d)document.documentElement.setAttribute("data-theme",d);}})();';

const JSON_LD_STRING = JSON.stringify(SOFTWARE_APPLICATION_JSON_LD);

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#0f172a" />
        <script
          data-default-theme={DEFAULT_WEB_THEME}
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON_LD_STRING }}
        />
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
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="root" preset="root" />;
}
