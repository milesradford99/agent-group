// FILE: ids.ts
// Purpose: The Session id rule shared with the Agent Group app.

const ENTITY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
export const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

export function isSessionId(id: string): boolean {
  return ENTITY_ID.test(id) && !RESERVED.has(id);
}

export function assertSessionId(id: string): string {
  if (!isSessionId(id)) {
    throw new Error(
      `Invalid session id "${id}": use letters, digits, ".", "_", ":" or "-", starting with a letter or digit.`,
    );
  }
  return id;
}
