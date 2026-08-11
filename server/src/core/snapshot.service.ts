import { PluginError } from "../errors.js";
import type { Storage } from "../ports/storage.js";
import {
  MAX_SNAPSHOTS,
  MAX_SNAPSHOT_BYTES,
  PERIOD_RE,
  type SaveSnapshotInput,
  type SnapshotSummary,
  type StoredSnapshot,
} from "../types.js";

/**
 * Storage-backed period-over-period snapshot history. A period label (e.g.
 * "2026-Q1", "2026.07", "FY_2026") can contain `.` and `_`, which the on-disk
 * allowlist either forbids (`.`) or which collide with FileStorage's own
 * `:`<->`__` escaping (`_`). Rather than a fragile character-substitution
 * scheme, the validated period is hex-encoded into a `[0-9a-f]` key with a
 * hyphen prefix — no `:`, no `__`, unambiguous and fully reversible. The
 * allowlist stays the sole path-traversal defense and is never loosened.
 */

const KEY_PREFIX = "snapshot-";

function encodePeriod(period: string): string {
  if (!PERIOD_RE.test(period)) {
    throw new PluginError("VALIDATION_ERROR", `Invalid period label: "${period}".`);
  }
  const hex = Buffer.from(period, "utf8").toString("hex");
  return KEY_PREFIX + hex;
}

function decodeKey(key: string): string {
  const hex = key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : key;
  return Buffer.from(hex, "hex").toString("utf8");
}

export class SnapshotService {
  constructor(private readonly storage: Storage) {}

  saveSnapshot(input: SaveSnapshotInput): SnapshotSummary {
    const key = encodePeriod(input.period);

    let serialized: string;
    try {
      serialized = JSON.stringify(input.metrics ?? null);
    } catch {
      throw new PluginError("VALIDATION_ERROR", "Snapshot metrics are not JSON-serializable.");
    }
    if (serialized.length > MAX_SNAPSHOT_BYTES) {
      throw new PluginError("LIMIT_EXCEEDED", "Snapshot payload is too large.");
    }

    if (this.storage.get<StoredSnapshot>(key) === undefined) {
      const count = this.storage.list(KEY_PREFIX).length;
      if (count >= MAX_SNAPSHOTS) {
        throw new PluginError("LIMIT_EXCEEDED", `At most ${MAX_SNAPSHOTS} snapshots may be stored.`);
      }
    }

    const record: StoredSnapshot = {
      period: input.period,
      metrics: input.metrics,
      savedAt: new Date().toISOString(),
    };
    this.storage.set(key, record);
    return { period: record.period, savedAt: record.savedAt };
  }

  listSnapshots(): SnapshotSummary[] {
    const summaries: SnapshotSummary[] = [];
    for (const key of this.storage.list(KEY_PREFIX)) {
      // A single corrupt/oversized file must not break listing the rest.
      let record: StoredSnapshot | undefined;
      try {
        record = this.storage.get<StoredSnapshot>(key);
      } catch {
        continue;
      }
      if (record !== undefined) {
        summaries.push({ period: record.period, savedAt: record.savedAt });
      }
    }
    return summaries.sort((a, b) => a.period.localeCompare(b.period));
  }

  getSnapshot(period: string): StoredSnapshot {
    const record = this.storage.get<StoredSnapshot>(encodePeriod(period));
    if (record === undefined) {
      throw new PluginError("NOT_FOUND", `No snapshot stored for period "${period}".`);
    }
    return record;
  }

  deleteSnapshot(period: string): { deleted: boolean } {
    const deleted = this.storage.delete(encodePeriod(period));
    if (!deleted) {
      throw new PluginError("NOT_FOUND", `No snapshot stored for period "${period}".`);
    }
    return { deleted };
  }

  /** Exposed for tests: round-trips a period through the on-disk key encoding. */
  static roundTripKey(period: string): string {
    return decodeKey(encodePeriod(period));
  }
}
