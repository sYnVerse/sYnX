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
import { DEFAULT_WEB_THEME } from "./features/list/christmas-theme";

import "./tailwind.css";

export const middleware: Route.MiddlewareFunction[] = [authMiddleware];

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&family=Outfit:wght@400;500;600;700;800&display=swap",
  },
];

const THEME_INIT_SCRIPT =
  '(function(){var s=document.currentScript;var d=s&&s.getAttribute("data-default-theme");try{var t=localStorage.getItem("synx_theme")||d;if(t)document.documentElement.setAttribute("data-theme",t);}catch(e){if(d)document.documentElement.setAttribute("data-theme",d);}})();';

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta
          name="description"
          content="sYnX: Sync your tasks. Execute your day. A beautiful, collaborative to-do list dashboard to stay productive together."
        />
        <title>sYnX | Sync your tasks. Execute your day.</title>
        <script
          data-default-theme={DEFAULT_WEB_THEME}
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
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
