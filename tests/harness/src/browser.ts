import { chromium } from 'playwright';

export interface ProbeChromiumOptions {
  label?: string;
  onError?: (err: Error) => void;
}

/**
 * Verify that Playwright's Chromium can launch in this environment.
 * Throws if `CI` is set; otherwise runs `onError` or logs a standard warning and returns the error.
 */
export async function probeChromium(options: ProbeChromiumOptions = {}): Promise<Error | undefined> {
  const launchError: Error | undefined = await chromium.launch().then(
    (b) => b.close().then(() => undefined),
    (err: Error) => err,
  );
  if (!launchError) return undefined;
  if (process.env.CI) throw launchError;
  if (options.onError) {
    options.onError(launchError);
  } else if (options.label) {
    console.warn(`[${options.label}] browser checks skipped: Chromium cannot start here.\n${launchError.message}`);
  }
  return launchError;
}
