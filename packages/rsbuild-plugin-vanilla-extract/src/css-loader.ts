import zlib from 'node:zlib';
import type { Rspack } from '@rsbuild/core';

// Turns `?source=<serialized css>` back into CSS text for Rsbuild's CSS pipeline.
export default function vanillaCssLoader(this: Rspack.LoaderContext): string {
  const query = typeof this.query === 'string' ? this.query : '';
  const source = new URLSearchParams(query.slice(1)).get('source') ?? '';
  return source.startsWith('#')
    ? zlib.gunzipSync(Buffer.from(source.slice(1), 'base64url')).toString()
    : Buffer.from(source, 'base64url').toString();
}
