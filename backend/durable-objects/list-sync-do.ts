import { DurableObject } from "cloudflare:workers";

/**
 * Durable Object hub for real-time list and user WebSocket fan-out.
 * Channels use deterministic names: `list:<listId>` and `user:<userId>`.
 */
export class ListSyncDO extends DurableObject<Env> {
  async fetch(_request: Request): Promise<Response> {
    return new Response("Not Implemented", { status: 501 });
  }
}
