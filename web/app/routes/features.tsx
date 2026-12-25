import { useState } from "react";
import { Link } from "react-router";
import type { Route } from "./+types/features";
import {
  MCP_CLIENT_SNIPPETS,
  MCP_ENDPOINT_URL,
  MCP_MANIFEST_URL,
  MCP_RESOURCE_METADATA_URL,
  MCP_SERVER_CARD_URL,
} from "~/constants/mcp";
import { SITE_URL, buildDefaultMeta } from "~/lib/seo";

export const meta: Route.MetaFunction = () =>
  buildDefaultMeta({
    title: "Features | sYnX — Collaborative Tasks & Wishlists",
    description:
      "Explore sYnX features: real-time collaborative lists, spoiler-free Wishlist Mode with guest claiming, Smart Views, recurring tasks, time tracking, and Android sync.",
    canonicalUrl: `${SITE_URL}/features`,
  });

const FEATURES = [
  {
    badge: "Real-Time Sync",
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    title: "Collaborative lists that stay in sync",
    description:
      "Share any list as view-only or collaborative edit with a single link. Changes propagate instantaneously across browsers and devices via Cloudflare Durable Objects.",
    bullets: [
      "Owner-approved delete requests for shared lists",
      "Per-list notification mute controls",
      "Activity log tracking collaborator updates",
    ],
  },
  {
    badge: "Wishlist Mode",
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    title: "Spoiler-free gift wishlists",
    description:
      "Flip any list into Wishlist Mode with Surprise Mode enabled. Friends and family can claim gifts directly from the link with zero sign-up required while keeping claims hidden from the owner.",
    bullets: [
      "One-tap guest claiming with undo support",
      "Automatic link metadata, price, and store previews",
      "Rich Open Graph cards when sharing wishlist links",
    ],
  },
  {
    badge: "Smart Views",
    badgeClass: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    title: "Focus on what matters next",
    description:
      "Smart Views pull tasks across all your lists into Today, Upcoming, Overdue, and Unscheduled queues so nothing slips through the cracks.",
    bullets: [
      "Natural-language quick add for dates, durations, and priorities",
      "One-click overdue rescheduling",
      "Calendar view for visual time planning",
    ],
  },
  {
    badge: "Task Depth",
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    title: "Built for real daily workflows",
    description:
      "Keep simple lists fast and unlock deeper tools whenever a project grows — without cluttering your screen.",
    bullets: [
      "Recurring tasks, nested subtasks, and completion prompts",
      "Focus timer, estimated durations, and Time Insights export",
      "Bulk actions, drag-and-drop ordering, and list archiving",
    ],
  },
] as const;

const FAQ_ITEMS = [
  {
    question: "Do I need an account to try sYnX?",
    answer:
      "No. Open sYnX and start creating lists immediately in guest mode. Sign in with sYnID anytime to sync your lists across devices and unlock reminders.",
  },
  {
    question: "Can friends claim wishlist items without signing in?",
    answer:
      "Yes. Guests visiting a shared wishlist link can claim or unclaim items without creating an account, and Surprise Mode keeps who claimed what hidden from the list owner.",
  },
  {
    question: "Which platforms does sYnX support?",
    answer:
      "sYnX runs in any modern web browser (desktop and mobile) and ships a companion Android app with offline support, reminder notifications, and home screen widgets.",
  },
] as const;

export default function FeaturesPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-white/10 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-slate-100 hover:text-white transition-colors"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-emerald-500 to-cyan-500 shadow-lg">
              <svg
                className="h-5 w-5 text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2.5"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
                />
              </svg>
            </span>
            <span className="font-display text-xl font-extrabold tracking-tight">
              sYnX
            </span>
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-4 text-sm font-medium">
            <a
              href="/download/android"
              className="text-slate-300 hover:text-emerald-300 transition-colors"
            >
              Android App
            </a>
            <Link
              to="/login"
              className="text-slate-300 hover:text-emerald-300 transition-colors"
            >
              Sign In
            </Link>
            <Link
              to="/"
              className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-600 transition-colors"
            >
              Open App
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-16">
        <section className="mx-auto max-w-3xl text-center">
          <p className="mb-4 inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-300">
            Free · Web &amp; Android · No sign-up required to start
          </p>
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
            Sync your tasks. Execute your day.
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-slate-300">
            sYnX brings real-time collaborative to-do lists, Smart Views, and
            spoiler-free gift wishlists together in one fast, distraction-free workspace.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/"
              className="rounded-xl bg-emerald-700 px-6 py-3 text-sm font-bold text-white shadow-lg hover:bg-emerald-600 transition-colors"
            >
              Start a Guest List
            </Link>
            <Link
              to="/login"
              className="rounded-xl border border-white/15 bg-slate-900 px-6 py-3 text-sm font-semibold text-slate-100 hover:border-emerald-400/50 hover:text-emerald-200 transition-colors"
            >
              Sign In with sYnID
            </Link>
            <a
              href="/download/android"
              className="rounded-xl border border-white/15 bg-slate-900 px-6 py-3 text-sm font-semibold text-slate-100 hover:border-sky-400/50 hover:text-sky-200 transition-colors"
            >
              Download Android App
            </a>
          </div>
        </section>

        <section aria-labelledby="core-features-heading" className="mt-20">
          <h2
            id="core-features-heading"
            className="font-display text-2xl font-bold text-white sm:text-3xl"
          >
            Everything you need to stay organized together
          </h2>
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {FEATURES.map((feature) => (
              <article
                key={feature.title}
                className="rounded-2xl border border-white/10 bg-slate-900/75 p-6 shadow-sm"
              >
                <span
                  className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${feature.badgeClass}`}
                >
                  {feature.badge}
                </span>
                <h3 className="mt-3 font-display text-xl font-bold text-white">
                  {feature.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-300">
                  {feature.description}
                </p>
                <ul className="mt-4 space-y-2 text-sm text-slate-300">
                  {feature.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                        aria-hidden="true"
                      />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section
          id="mcp"
          aria-labelledby="mcp-heading"
          className="mt-20 rounded-2xl border border-emerald-500/25 bg-slate-900/75 p-6 sm:p-8"
        >
          <span className="inline-block rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
            AI Integrations · MCP
          </span>
          <h2
            id="mcp-heading"
            className="mt-3 font-display text-2xl font-bold text-white sm:text-3xl"
          >
            Connect with MCP
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">
            Connect compatible AI clients to your sYnX lists over Streamable HTTP using
            OAuth 2.1 Bearer authentication via sYnID. Query Smart Views, search tasks,
            create lists, and complete items with instant sync to web and Android — while
            Wishlist Surprise Mode keeps gift claims hidden from list owners.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <code className="rounded-xl border border-white/10 bg-slate-950/90 px-4 py-2.5 text-sm text-emerald-300 select-all">
              {MCP_ENDPOINT_URL}
            </code>
            <a
              href={MCP_SERVER_CARD_URL}
              className="rounded-xl border border-white/15 bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-emerald-400/50 hover:text-emerald-200 transition-colors"
            >
              Server Card (SEP-1649)
            </a>
            <a
              href={MCP_MANIFEST_URL}
              className="rounded-xl border border-white/15 bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-emerald-400/50 hover:text-emerald-200 transition-colors"
            >
              MCP Manifest (SEP-1960)
            </a>
            <a
              href={MCP_RESOURCE_METADATA_URL}
              className="rounded-xl border border-white/15 bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-emerald-400/50 hover:text-emerald-200 transition-colors"
            >
              OAuth Resource Metadata (RFC 9728)
            </a>
          </div>
          <McpClientSetupGrid />
        </section>

        <section aria-labelledby="faq-heading" className="mt-20">
          <h2
            id="faq-heading"
            className="font-display text-2xl font-bold text-white sm:text-3xl"
          >
            Frequently asked questions
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {FAQ_ITEMS.map((item) => (
              <article
                key={item.question}
                className="rounded-2xl border border-white/10 bg-slate-900/60 p-5"
              >
                <h3 className="text-base font-bold text-white">{item.question}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-300">
                  {item.answer}
                </p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-slate-900/50">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-4 px-6 py-8 text-sm text-slate-400 sm:flex-row">
          <p>
            sYnX · Built by{" "}
            <a
              href="https://christran.io"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-200 underline decoration-slate-500 underline-offset-2 hover:text-emerald-300 hover:decoration-emerald-300 transition-colors"
            >
              Chris Tran
            </a>
          </p>
          <div className="flex flex-wrap items-center gap-5">
            <a
              href="https://github.com/sYnVerse/sYnX"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-emerald-300 transition-colors"
            >
              GitHub
            </a>
            <a
              href="https://christran.io/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-emerald-300 transition-colors"
            >
              Privacy
            </a>
            <a
              href="https://christran.io/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-emerald-300 transition-colors"
            >
              Terms
            </a>
            <a
              href="https://christran.io/support"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-emerald-300 transition-colors"
            >
              Support
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function McpClientSetupGrid() {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 2000);
  };

  return (
    <div className="mt-6 grid gap-4 md:grid-cols-2">
      {MCP_CLIENT_SNIPPETS.map((client) => (
        <article
          key={client.id}
          className="flex flex-col rounded-xl border border-white/10 bg-slate-950/70 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">{client.label}</h3>
            <div className="flex items-center gap-2">
              {client.installUrl && client.installLabel && (
                <a
                  href={client.installUrl}
                  className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-600 transition-colors"
                >
                  {client.installLabel}
                </a>
              )}
              <button
                type="button"
                onClick={() => handleCopy(client.id, client.snippet)}
                className="rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-emerald-400/50 hover:text-emerald-200 transition-colors cursor-pointer"
              >
                {copiedId === client.id ? "Copied!" : client.copyLabel}
              </button>
            </div>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">{client.hint}</p>
          <pre className="mt-2.5 overflow-x-auto rounded-lg border border-white/10 bg-slate-950 p-3 text-xs leading-relaxed text-emerald-300 select-all">
            <code>{client.snippet}</code>
          </pre>
        </article>
      ))}
    </div>
  );
}
