import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const LAYER = 'vanilla-extract';
export const RUNTIME_DIR = path.join(here, 'runtime');
export const ENTRY = path.join(RUNTIME_DIR, 'entry.js');
export const REGISTRY = path.join(RUNTIME_DIR, 'registry.js');
export const LOADER = path.join(here, 'loader.mjs');
export const CSS_LOADER = path.join(here, 'css-loader.mjs');
// Per-environment state shared between the Node side and code executed by importModule.
export const STORE_NAME = '__RSBUILD_VANILLA_EXTRACT__';
export const STORE = `globalThis.${STORE_NAME}`;
export const CSS_TS = /\.css\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
export const JS = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
export const VIRTUAL_CSS = /\.vanilla\.css$/;
