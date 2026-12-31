import { useEffect, useRef } from 'react';
import { data } from 'react-router';
import type { Route } from './+types/download.android';
import { getCloudflareContext } from '@synx/backend/services/context.server';
import { MOBILE_APP_VERSION } from '@synx/shared/mobile-version';
import { SITE_URL, buildDefaultMeta } from '~/lib/seo';

const DOWNLOAD_DESCRIPTION =
  'Install the latest sYnX Android APK — fast, cross-platform task and wishlist manager.';
const CANONICAL_URL = `${SITE_URL}/download/android`;

function tryGetEnv(context: unknown): Record<string, string | undefined> | null {
  try {
    const env: unknown = getCloudflareContext(context).env;
    if (typeof env === 'object' && env !== null) {
      const record: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(env)) {
        if (typeof v === 'string' || v === undefined) {
          record[k] = v;
        }
      }
      return record;
    }
    return null;
  } catch {
    return null;
  }
}

function isValidHttpsDownloadUrl(value: string): boolean {
  if (!value || value.includes('/download/android')) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractSafeApkFileName(targetUrl: string): string {
  try {
    const rawBase = new URL(targetUrl).pathname.split('/').pop() || '';
    const sanitized = rawBase.replace(/[^A-Za-z0-9._-]/g, '');
    return sanitized && sanitized !== '.' && sanitized !== '..' ? sanitized : 'synx.apk';
  } catch {
    return 'synx.apk';
  }
}

function extractVersionFromFileName(fileName: string): string {
  const match = fileName.match(/(?:^|[-_.])v?(\d+\.\d+\.\d+)(?=[-_.]|$)/i);
  return match ? match[1] : MOBILE_APP_VERSION;
}

export const headers: Route.HeadersFunction = ({ loaderHeaders }) => loaderHeaders;

export const meta: Route.MetaFunction = ({ loaderData }) => {
  const title =
    loaderData?.available && loaderData.version
      ? `Download sYnX for Android (v${loaderData.version})`
      : 'Download sYnX for Android';

  return buildDefaultMeta({
    title,
    description: DOWNLOAD_DESCRIPTION,
    canonicalUrl: CANONICAL_URL,
  });
};

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = tryGetEnv(context);
  const url = new URL(request.url);
  const direct = url.searchParams.get('direct') === '1';
  const autoDownload = url.searchParams.get('auto') === '1';
  const targetUrl = (env?.ANDROID_DOWNLOAD_URL || env?.MOBILE_DOWNLOAD_URL || '').trim();

  if (!isValidHttpsDownloadUrl(targetUrl)) {
    if (direct) {
      return new Response('Android APK download is temporarily unavailable.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    return data(
      {
        available: false,
        downloadUrl: null,
        fileName: null,
        version: MOBILE_APP_VERSION,
        autoDownload: false,
      },
      {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  if (direct) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: targetUrl,
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  const fileName = extractSafeApkFileName(targetUrl);
  const version = extractVersionFromFileName(fileName);

  return {
    available: true,
    downloadUrl: targetUrl,
    fileName,
    version,
    autoDownload,
  };
}

function shouldStartAutoDownload(
  autoDownload: boolean,
  available: boolean,
  alreadyTriggered: boolean,
): boolean {
  if (!autoDownload) return false;
  if (!available) return false;
  return !alreadyTriggered;
}

function triggerApkDownload(downloadUrl: string, fileName: string | null): void {
  const link = document.createElement('a');
  link.href = downloadUrl;
  if (fileName) {
    link.download = fileName;
  }
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function DownloadHero({ version }: { version: string | null }) {
  return (
    <>
      <img
        src="/icon-192.png"
        alt="sYnX"
        width={80}
        height={80}
        className="h-20 w-20 rounded-2xl shadow-lg ring-1 ring-white/10"
      />

      <h1 className="mt-5 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
        sYnX for Android
      </h1>

      {version ? (
        <span className="mt-2.5 inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-0.5 text-xs font-semibold text-emerald-300">
          v{version}
        </span>
      ) : null}
    </>
  );
}

function InstallSteps() {
  return (
    <ol className="mt-6 w-full space-y-2.5 rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-left text-xs leading-relaxed text-slate-300">
      <li className="flex items-start gap-2.5">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-[11px] font-bold text-emerald-300">
          1
        </span>
        <span>
          Open the downloaded <span className="font-semibold text-slate-100">.apk</span> file from
          your notifications or Files app.
        </span>
      </li>
      <li className="flex items-start gap-2.5">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-[11px] font-bold text-emerald-300">
          2
        </span>
        <span>
          If prompted, allow{' '}
          <span className="font-semibold text-slate-100">Install unknown apps</span> for your
          browser and tap <span className="font-semibold text-slate-100">Install</span>.
        </span>
      </li>
    </ol>
  );
}

function DownloadReadySection({
  downloadUrl,
  fileName,
  autoDownload,
}: {
  downloadUrl: string;
  fileName: string | null;
  autoDownload: boolean;
}) {
  return (
    <>
      {fileName ? (
        <p className="mt-3 break-all rounded-lg border border-white/10 bg-slate-950/70 px-3 py-1.5 font-mono text-xs text-slate-300">
          {fileName}
        </p>
      ) : null}

      <p className="mt-4 text-sm leading-relaxed text-slate-300">
        Fast, cross-platform task lists and spoiler-free wishlists with real-time sync.
      </p>

      <a
        href={downloadUrl}
        download={fileName ?? undefined}
        rel="noopener"
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:from-emerald-500 hover:to-cyan-500 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:ring-offset-2 focus:ring-offset-slate-900"
      >
        <svg
          className="h-5 w-5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2.2"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V4"
          />
        </svg>
        Download APK
      </a>

      {autoDownload ? (
        <p className="mt-2.5 text-xs text-emerald-300/90">
          Starting your download automatically — tap above if it doesn&apos;t begin.
        </p>
      ) : null}

      <InstallSteps />
    </>
  );
}

function DownloadUnavailableNotice() {
  return (
    <div className="mt-5 w-full rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-sm text-amber-100">
      <p className="font-semibold">Download temporarily unavailable</p>
      <p className="mt-1.5 text-xs leading-relaxed text-amber-200/80">
        The latest Android APK link isn&apos;t configured right now. Please check back shortly or
        use sYnX on the web.
      </p>
    </div>
  );
}

export default function DownloadAndroidPage({ loaderData }: Route.ComponentProps) {
  const { available, downloadUrl, fileName, version, autoDownload } = loaderData;
  const hasTriggeredAutoDownload = useRef(false);
  const readyDownloadUrl = available ? downloadUrl : null;
  const displayVersion = available ? version : null;

  useEffect(() => {
    if (!readyDownloadUrl) return;
    if (!shouldStartAutoDownload(autoDownload, available, hasTriggeredAutoDownload.current)) {
      return;
    }
    hasTriggeredAutoDownload.current = true;
    triggerApkDownload(readyDownloadUrl, fileName);
  }, [autoDownload, available, readyDownloadUrl, fileName]);

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-slate-950 px-5 py-10 text-slate-100">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.14),_transparent_55%),radial-gradient(ellipse_at_bottom,_rgba(14,165,233,0.10),_transparent_55%)]"
      />

      <main className="relative z-10 w-full max-w-md rounded-3xl border border-white/10 bg-slate-900/75 p-7 shadow-2xl backdrop-blur-xl sm:p-8">
        <div className="flex flex-col items-center text-center">
          <DownloadHero version={displayVersion} />

          {readyDownloadUrl ? (
            <DownloadReadySection
              downloadUrl={readyDownloadUrl}
              fileName={fileName}
              autoDownload={autoDownload}
            />
          ) : (
            <DownloadUnavailableNotice />
          )}

          <a
            href={SITE_URL}
            className="mt-6 inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition-colors hover:text-emerald-300"
          >
            <span aria-hidden="true">&larr;</span>
            Back to synx.christran.io
          </a>
        </div>
      </main>
    </div>
  );
}
