import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PluginError } from "../errors.js";

/**
 * Minimal key-value storage port. Core services depend only on this
 * interface, never on the file system directly, which keeps them testable
 * and confines all disk access to one sandboxed directory.
 */
export interface Storage {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  delete(key: string): boolean;
  /** Returns all keys, optionally filtered by prefix. */
  list(prefix?: string): string[];
}

/** In-memory storage for tests and hosts without a data directory. */
export class MemoryStorage implements Storage {
  private readonly map = new Map<string, unknown>();

  get<T>(key: string): T | undefined {
    return this.map.get(key) as T | undefined;
  }
  set<T>(key: string, value: T): void {
    this.map.set(key, value);
  }
  delete(key: string): boolean {
    return this.map.delete(key);
  }
  list(prefix = ""): string[] {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}

const KEY_PATTERN = /^[A-Za-z0-9:_-]{1,200}$/;

/** Hard cap on a single stored value's on-disk size (§S item 8). */
const MAX_VALUE_BYTES = 5_000_000;

/**
 * JSON-file-per-key storage rooted at a single directory (the plugin's
 * ${CLAUDE_PLUGIN_DATA}). Keys are validated against a strict allowlist so a
 * key can never traverse outside the root ("../", absolute paths, etc.).
 */
export class FileStorage implements Storage {
  constructor(private readonly root: string) {
    mkdirSync(root, { recursive: true });
  }

  private pathFor(key: string): string {
    if (!KEY_PATTERN.test(key)) {
      throw new PluginError(
        "VALIDATION_ERROR",
        `Invalid storage key "${key}": only [A-Za-z0-9:_-], max 200 chars.`,
      );
    }
    // ":" is legal in keys but not ideal in filenames on all platforms.
    return join(this.root, key.replaceAll(":", "__") + ".json");
  }

  private keyFor(fileName: string): string {
    return fileName.replace(/\.json$/, "").replaceAll("__", ":");
  }

  get<T>(key: string): T | undefined {
    try {
      const raw = readFileSync(this.pathFor(key), "utf8");
      if (raw.length > MAX_VALUE_BYTES) {
        throw new PluginError("STORAGE_ERROR", `Stored value for "${key}" is too large.`);
      }
      return JSON.parse(raw) as T;
    } catch (e: unknown) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      if (e instanceof PluginError) throw e;
      // Corrupted/partial JSON on disk must not crash the server (§S item 8).
      throw new PluginError("STORAGE_ERROR", `Failed to read "${key}".`);
    }
  }

  set<T>(key: string, value: T): void {
    try {
      writeFileSync(this.pathFor(key), JSON.stringify(value), "utf8");
    } catch (e: unknown) {
      if (e instanceof PluginError) throw e;
      throw new PluginError("STORAGE_ERROR", `Failed to write "${key}".`);
    }
  }

  delete(key: string): boolean {
    try {
      rmSync(this.pathFor(key));
      return true;
    } catch (e: unknown) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      if (e instanceof PluginError) throw e;
      throw new PluginError("STORAGE_ERROR", `Failed to delete "${key}".`);
    }
  }

  list(prefix = ""): string[] {
    return readdirSync(this.root)
      .filter((f) => f.endsWith(".json"))
      .map((f) => this.keyFor(f))
      .filter((k) => k.startsWith(prefix))
      .sort();
  }
}
