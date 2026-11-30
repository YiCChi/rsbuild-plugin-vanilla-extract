import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Long, real path of the system temp directory.
 * Windows CI runners can report an 8.3 `TEMP`; resolving avoids path comparison mismatches.
 */
export const TMP: string = fs.realpathSync.native(os.tmpdir());

const tempDirs: string[] = [];
const liveChildren = new Set<ChildProcess>();

/** Remove a directory recursively with retries for transient Windows file locks. */
export function rmDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/**
 * Build a clean environment for child processes: strip `NODE_PATH` (pnpm virtual store),
 * `NODE_ENV` (set by Rstest), and all `RSTEST*` keys (which affect child Rstest and Rsdoctor).
 */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_ENV;
  for (const k of Object.keys(env)) {
    if (k.startsWith('RSTEST')) delete env[k];
  }
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return Object.assign(env, extra);
}

/** Symlink a directory at `at` using a Windows-compatible junction (requires no privileges). */
export function link(at: string, target: string): void {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
}

/** Create and register a temporary directory that will be removed on cleanup. */
export function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(TMP, prefix));
  tempDirs.push(dir);
  return dir;
}

/** Register a child process so `killChildren` / `cleanup` terminates it if still alive. */
export function trackChild<T extends ChildProcess>(p: T): T {
  liveChildren.add(p);
  p.once('exit', () => liveChildren.delete(p));
  return p;
}

/** Force-kill every tracked child process that has not exited yet. */
export function killChildren(): void {
  for (const p of liveChildren) p.kill('SIGKILL');
  liveChildren.clear();
}

/** Remove every temporary directory created via `makeTempDir`. */
export function removeTempDirs(): void {
  for (const dir of tempDirs.splice(0)) rmDir(dir);
}

/** Kill all tracked child processes and remove all registered temporary directories. */
export function cleanup(): void {
  killChildren();
  removeTempDirs();
}

process.once('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    cleanup();
    process.kill(process.pid, signal);
  });
}

export interface ProcessRunResult {
  ok: boolean;
  code: number | null;
  log: string;
  ms: number;
}

/** Spawn `process.execPath` with `args` in `cwd`, capturing combined stdout/stderr. */
export function runNode(
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<ProcessRunResult> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const p = trackChild(spawn(process.execPath, [...args], { cwd, env: childEnv(env) }));
    let log = '';
    p.stdout.on('data', (d) => {
      log += d;
    });
    p.stderr.on('data', (d) => {
      log += d;
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ ok: code === 0, code, log, ms: Date.now() - start }));
  });
}

export interface ManagedProcess {
  readonly log: string;
  /** Number of matches of `re` in the combined log so far. */
  count: (re: RegExp | string) => number;
  /** Resolves true once `re` matches at least `count` times; false on timeout or early exit. */
  waitFor: (re: RegExp | string, opts?: { count?: number; timeout?: number; interval?: number }) => Promise<boolean>;
  stop: () => Promise<void>;
}

const toGlobalRegex = (re: RegExp | string): RegExp =>
  re instanceof RegExp
    ? new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
    : new RegExp(re, 'g');

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Spawn a tracked long-running Node child process with log matching and clean shutdown. */
export function startNode(args: readonly string[], cwd: string, env: Record<string, string> = {}): ManagedProcess {
  const p = trackChild(spawn(process.execPath, [...args], { cwd, env: childEnv(env) }));
  let log = '';
  p.stdout.on('data', (d) => {
    log += d;
  });
  p.stderr.on('data', (d) => {
    log += d;
  });
  const count = (re: RegExp | string): number => (log.match(toGlobalRegex(re)) ?? []).length;
  const exited = () => p.exitCode !== null || p.signalCode !== null;
  return {
    get log() {
      return log;
    },
    count,
    async waitFor(re, { count: target = 1, timeout = 30_000, interval = 50 } = {}) {
      const t = Date.now();
      while (Date.now() - t < timeout) {
        if (count(re) >= target) return true;
        if (exited()) return count(re) >= target;
        await sleep(interval);
      }
      return false;
    },
    stop: () =>
      new Promise((resolve) => {
        if (exited()) return resolve();
        p.once('exit', () => resolve());
        p.kill('SIGKILL');
      }),
  };
}

/** Return an ephemeral TCP port on `127.0.0.1` that was free a moment ago. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

/** Sorted POSIX relative paths of files under `dir` whose name ends with `ext`. */
export function listFiles(dir: string, ext: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

/** Contents of every file under `dir` whose name ends with `ext`, joined in sorted path order. */
export const readAll = (dir: string, ext: string): string =>
  listFiles(dir, ext)
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');
