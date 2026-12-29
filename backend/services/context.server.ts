import { createContext } from 'react-router';
import type { PlatformProxy } from 'wrangler';

export interface CloudflarePlatformContext {
  env: Env;
  ctx: ExecutionContext | PlatformProxy<Env>['ctx'];
  cf?: Request['cf'];
  caches?: CacheStorage | PlatformProxy<Env>['caches'];
}

export const cloudflareContext = createContext<CloudflarePlatformContext>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isCloudflarePlatformContext(value: unknown): value is CloudflarePlatformContext {
  return isRecord(value) && 'env' in value && 'ctx' in value;
}

function hasContextGetter(value: unknown): value is { get: (key: unknown) => unknown } {
  return isRecord(value) && 'get' in value && typeof value.get === 'function';
}

export function getCloudflareContext(context: unknown): CloudflarePlatformContext {
  if (hasContextGetter(context)) {
    const val = context.get(cloudflareContext);
    if (isCloudflarePlatformContext(val)) return val;
  }
  if (isRecord(context) && isCloudflarePlatformContext(context.cloudflare)) {
    return context.cloudflare;
  }
  throw new Error('Cloudflare context is not available in current request context');
}
