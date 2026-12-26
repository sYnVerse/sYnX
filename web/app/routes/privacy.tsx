import { Link } from "react-router";
import type { Route } from "./+types/privacy";
import { SITE_URL, buildDefaultMeta } from "~/lib/seo";

export const meta: Route.MetaFunction = () =>
  buildDefaultMeta({
    title: "Privacy Policy | sYnX",
    description:
      "How sYnX handles your account data, encrypted tokens, and Google Tasks API Limited Use disclosures.",
    canonicalUrl: `${SITE_URL}/privacy`,
  });

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 antialiased selection:bg-indigo-500/30">
      <div className="max-w-3xl mx-auto px-5 py-10 sm:py-16">
        <header className="flex items-center justify-between gap-4 mb-10">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-white transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back to sYnX
          </Link>
          <span className="text-[11px] font-bold uppercase tracking-widest text-indigo-300 bg-indigo-500/10 border border-indigo-500/25 rounded-full px-3 py-1">
            Privacy &amp; Data Use
          </span>
        </header>

        <main className="space-y-8">
          <div className="space-y-3">
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              sYnX Privacy Policy
            </h1>
            <p className="text-sm text-slate-400">
              Last updated: December 26, 2026
            </p>
            <p className="text-slate-300 leading-relaxed">
              sYnX is built to keep your lists, tasks, and optional integrations private,
              minimal, and under your control. This policy explains what data sYnX stores
              and how optional Google Tasks synchronization uses Google user data.
            </p>
          </div>

          <section className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-6 space-y-3">
            <h2 className="text-lg font-bold text-white">Account &amp; Task Data</h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              When you sign in to sYnX, we store your lists, tasks, subtasks, reminder
              preferences, time zone, and account profile metadata in our Cloudflare D1
              database solely to provide synchronization across web and mobile devices,
              shared lists, and reminders you opt in to receive.
            </p>
            <p className="text-sm text-slate-300 leading-relaxed">
              Guest mode lists stay locally in your browser unless you explicitly share
              a list or sign in to migrate your data.
            </p>
          </section>

          <section
            id="google-tasks"
            className="rounded-2xl border border-indigo-500/25 bg-indigo-500/[0.05] p-6 space-y-4"
          >
            <h2 className="text-lg font-bold text-white">
              Google Tasks Integration &amp; Limited Use Disclosure
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              If you voluntarily connect Google Tasks in Settings, sYnX requests the{" "}
              <code className="px-1.5 py-0.5 rounded bg-black/40 text-indigo-200 text-xs">
                https://www.googleapis.com/auth/tasks
              </code>{" "}
              OAuth scope alongside basic OpenID identity (
              <code className="px-1.5 py-0.5 rounded bg-black/40 text-indigo-200 text-xs">
                openid email
              </code>
              ) to display which Google account is connected and sync your chosen lists.
            </p>
            <ul className="space-y-2 text-sm text-slate-300 list-disc pl-5">
              <li>
                <strong className="text-white">How we use Google data:</strong> We read,
                create, update, move, and delete Google task lists and tasks strictly to
                perform two-way sync and optional user-selected list import between sYnX
                and your Google Tasks account.
              </li>
              <li>
                <strong className="text-white">How we protect tokens:</strong> Your Google
                OAuth refresh token is encrypted at rest using AES-256-GCM before storage
                in D1. Access tokens are held only in memory during an active sync request.
              </li>
              <li>
                <strong className="text-white">No ads, resale, or model training:</strong>{" "}
                sYnX never sells Google user data, never uses it for advertising, and never
                uses it to train generalized AI or machine-learning models.
              </li>
              <li>
                <strong className="text-white">Limited Use compliance:</strong> sYnX&apos;s
                use and transfer of information received from Google APIs adheres to the{" "}
                <a
                  href="https://developers.google.com/terms/api-services-user-data-policy"
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-300 underline hover:text-indigo-200"
                >
                  Google API Services User Data Policy
                </a>
                , including the Limited Use requirements.
              </li>
            </ul>
          </section>

          <section className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-6 space-y-3">
            <h2 className="text-lg font-bold text-white">Revoking Access &amp; Deletion</h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              You can disconnect Google Tasks at any time from{" "}
              <strong className="text-white">Settings → Google Tasks Sync</strong>.
              Disconnecting sends a token revocation request to Google and permanently
              deletes your encrypted refresh token, sync queue entries, and stored list/task
              link mappings from sYnX. Your existing Google task lists remain intact in
              Google Tasks.
            </p>
            <p className="text-sm text-slate-300 leading-relaxed">
              You can also revoke sYnX&apos;s access at any time from your{" "}
              <a
                href="https://myaccount.google.com/permissions"
                target="_blank"
                rel="noreferrer"
                className="text-indigo-300 underline hover:text-indigo-200"
              >
                Google Account third-party access settings
              </a>
              .
            </p>
          </section>

          <footer className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
            <span>sYnX · synx.christran.io</span>
            <div className="flex items-center gap-4">
              <Link to="/features" className="hover:text-white transition-colors">
                Features
              </Link>
              <Link to="/" className="hover:text-white transition-colors">
                Open App
              </Link>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
