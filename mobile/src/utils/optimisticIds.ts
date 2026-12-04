export const TEMP_TODO_ID_PREFIX = "temp_";

let tempTodoCounter = 0;

/** Returns true when `id` is a client-generated temporary todo ID awaiting server persistence. */
export function isTempTodoId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(TEMP_TODO_ID_PREFIX);
}

/** Generates a unique temporary client ID for optimistic todo creation before the server responds. */
export function createTempTodoId(): string {
  tempTodoCounter += 1;
  return `${TEMP_TODO_ID_PREFIX}${Date.now()}_${tempTodoCounter}`;
}
