import zlib from 'node:zlib';

// Turns `?source=<serialized css>` back into CSS text for Rsbuild's CSS pipeline.
export default function vanillaCssLoader() {
  const source = new URLSearchParams(this.query.slice(1)).get('source') ?? '';
  return source.startsWith('#')
    ? zlib.gunzipSync(Buffer.from(source.slice(1), 'base64url')).toString()
    : Buffer.from(source, 'base64url').toString();
}
