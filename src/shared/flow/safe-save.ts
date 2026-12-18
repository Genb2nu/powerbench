import { danglingSteps, sameFlow, withKeysKept } from "./connrefs";

/** What happened to the flow when a save was refused. */
export type RefusedOutcome =
  /** Re-read: exactly as before. */
  | "unchanged"
  /** Power Automate kept part of it; Powerbench put the earlier version back. */
  | "restored"
  /** Power Automate kept part of it and putting it back failed too. */
  | "changed"
  /** Couldn't read the flow again to check. */
  | "unknown";

export class SaveRefused extends Error {
  constructor(
    readonly original: Error,
    readonly outcome: RefusedOutcome,
  ) {
    super(original.message);
  }
}

export type SaveDeps = {
  /** Saves JSON; returns the new modified time. Throws when refused (or on a conflict). */
  save: (json: string, expectedModifiedOn: string, force: boolean) => Promise<string>;
  /** Reads the flow as it is now. */
  read: () => Promise<string>;
};

/**
 * Saves a connection change all or nothing, as far as Power Automate allows:
 *  1. the new steps with every old key still listed (a half-kept save can't strand a step),
 *  2. then the unused keys dropped.
 * If step 1 is refused, re-read the flow; if Power Automate changed it anyway, put `before` back.
 * If step 2 is refused, the flow is already consistent (steps moved, old keys just still listed).
 * Returns whether step 2 went through.
 */
export async function saveAllOrNothing(deps: SaveDeps, before: string, final: string, modifiedOn: string, force = false): Promise<{ tidied: boolean }> {
  // Never send a flow where a step names a connection key the flow doesn't list.
  const loose = danglingSteps(final);
  if (loose.length) throw new Error(`Not saved: steps would name connection keys the flow doesn't list (${[...new Set(loose.map((d) => d.key))].join(", ")}).`);
  const first = withKeysKept(final, before);
  let at: string;
  try {
    at = await deps.save(first, modifiedOn, force);
  } catch (err) {
    if ((err as Error).name === "SaveConflict" || (err as { modifiedOn?: unknown }).modifiedOn !== undefined) throw err;
    throw new SaveRefused(err as Error, await checkAndRestore(deps, before));
  }
  if (first === final) return { tidied: true };
  try {
    await deps.save(final, at, true);
    return { tidied: true };
  } catch {
    return { tidied: false };
  }
}

async function checkAndRestore(deps: SaveDeps, before: string): Promise<RefusedOutcome> {
  let now: string;
  try {
    now = await deps.read();
  } catch {
    return "unknown";
  }
  if (sameFlow(now, before)) return "unchanged";
  try {
    await deps.save(before, "", true);
  } catch {
    /* the put-back can be refused by the same check: look at what is there now */
  }
  try {
    return sameFlow(await deps.read(), before) ? "restored" : "changed";
  } catch {
    return "unknown";
  }
}
