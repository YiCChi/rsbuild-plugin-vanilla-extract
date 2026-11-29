// The documentation site: every page exists in both languages with the same structure
// (headings, code, components), the built site has no broken internal link or anchor,
// the generated conformance tables are current, the options page documents every option
// of the plugin's source, and the components styled with .css.ts reach the output.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, test } from '@rstest/core';

import zh from '../i18n/zh.json' with { type: 'json' };
// @ts-expect-error: a plain .mjs script without declarations
import { expectedPartials } from '../scripts/sync-conformance.mjs';

const WEBSITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(WEBSITE, 'docs');
const OUT = path.join(WEBSITE, 'doc_build');
const PLUGIN_SRC = path.join(WEBSITE, '../packages/rsbuild-plugin-vanilla-extract/src');
const LANGS = ['en', 'zh'] as const;

const posix = (p: string) => p.split(path.sep).join('/');

/** Files under `dir`, relative, posix, sorted. */
function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => posix(path.relative(dir, path.join(e.parentPath, e.name))))
    .sort();
}

const read = (...p: string[]) => fs.readFileSync(path.join(...p), 'utf8');

// ---------------------------------------------------------------------------------------
// Source: both languages

interface PageShape {
  frontmatterKeys: string[];
  headings: string[];
  code: string[];
  imports: string[];
  components: string[];
}

/** What must be the same in both languages: anything but prose. */
function shape(source: string): PageShape {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(source);
  const frontmatterKeys = (fm?.[1] ?? '').match(/^\s*-?\s*[\w-]+(?=:)/gm)?.map((k) => k.trim()) ?? [];
  const body = fm ? source.slice(fm[0].length) : source;
  const code: string[] = [];
  const prose = body.replace(/^```[^\n]*\n[\s\S]*?^```$/gm, (block) => {
    code.push(block);
    return '';
  });
  // Every heading below the title carries an explicit id, the same in both languages.
  const headings = [...prose.matchAll(/^(#{2,6}) .*?(\{#[\w-]+\})?$/gm)].map((m) => `${m[1]} ${m[2] ?? '(no id)'}`);
  const imports = prose.match(/^import .*$/gm) ?? [];
  const components = prose.match(/<[A-Z]\w*[^>]*\/>/g) ?? [];
  return { frontmatterKeys, headings, code, imports, components };
}

interface ProseShape {
  /** Inline code of each paragraph, list item and table row, in document order. */
  units: string[];
  links: string[];
  numbers: string[];
  paragraphs: number;
  listItems: number;
  tableRows: number;
}

// Values whose order in a sentence matters (`'debug'` in development, `'short'` in production).
const ORDERED = /`(?:'debug'|'short'|true|false)`/;

/**
 * What the prose of both languages must share, block by block: the inline code of every
 * paragraph, list item and table row (sorted, since word order differs between languages,
 * except where it holds values like `'debug'` / `'short'` or `true` / `false`), link
 * targets, numbers (defaults, versions, sizes), and the count of paragraphs, list items
 * and table rows. Placeholders inside code (`<name>`, translated on the Chinese pages) are
 * not compared.
 */
function prose(source: string): ProseShape {
  const body = source
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/^```[^\n]*\n[\s\S]*?^```$/gm, '')
    .replace(/^import .*$/gm, '')
    .replace(/^<[A-Z][^\n]*\/>$/gm, '')
    .replace(/[ \t]*\{#[\w-]+\}/g, '');
  const blocks = body
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  const isList = (b: string) => /^(?:[-*]|\d+\.)\s/.test(b);
  const pieces = blocks.flatMap((b) =>
    b.startsWith('|') ? b.split('\n') : isList(b) ? b.split(/\n(?=\s*(?:[-*]|\d+\.)\s)/) : [b],
  );
  const units = pieces.map((u) => {
    const code = (u.match(/`[^`\n]+`/g) ?? []).map((c) => c.replace(/<[^<>]*>/g, '<…>'));
    return (ORDERED.test(u) ? code : code.sort()).join(' ');
  });
  const links = [...body.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] as string).sort();
  const text = body.replace(/`[^`\n]+`/g, '').replace(/\]\([^)\s]+\)/g, ']');
  const numbers = (text.match(/\d+(?:\.\d+)*/g) ?? []).sort();
  const paragraphs = blocks.filter((b) => !b.startsWith('#') && !b.startsWith('|') && !isList(b)).length;
  const listItems = (body.match(/^\s*(?:[-*]|\d+\.)\s/gm) ?? []).length;
  const tableRows = (body.match(/^\|/gm) ?? []).length;
  return { units, links, numbers, paragraphs, listItems, tableRows };
}

/**
 * Documented differences between the languages, per page (path under docs/<lang>/). Each
 * entry names a field and why; the field is then not compared for that page.
 */
const PROSE_EXCEPTIONS: Record<string, Partial<Record<keyof ProseShape, string>>> = {};

/** A navigation or sidebar file without its labels (and without the language of route patterns). */
const unlabeled = (json: string): unknown =>
  JSON.parse(json, (k, v) =>
    k === 'label' || k === 'text' ? '<label>' : k === 'activeMatch' ? String(v).replace(/^\^\/zh\//, '^/') : v,
  );

describe('translations', () => {
  const en = files(path.join(DOCS, 'en'));
  const zh = files(path.join(DOCS, 'zh'));

  test('every page and navigation file exists in both languages', () => {
    expect(en.length).toBeGreaterThan(10);
    expect(zh).toEqual(en);
  });

  test.each(en.filter((f) => f.endsWith('.json')))('%s: same navigation, translated labels', (file) => {
    expect(unlabeled(read(DOCS, 'zh', file))).toEqual(unlabeled(read(DOCS, 'en', file)));
  });

  test.each(en.filter((f) => /\.mdx?$/.test(f)))('%s: same headings, code, imports and components', (file) => {
    const a = shape(read(DOCS, 'en', file));
    const b = shape(read(DOCS, 'zh', file));
    expect(
      a.headings.every((h) => !h.endsWith('(no id)')),
      `headings without {#id} in en/${file}`,
    ).toBe(true);
    expect(b).toEqual(a);
  });

  test.each(en.filter((f) => /\.mdx?$/.test(f)))('%s: same inline code, links, numbers and structure', (file) => {
    const a = prose(read(DOCS, 'en', file));
    const b = prose(read(DOCS, 'zh', file));
    for (const key of Object.keys(PROSE_EXCEPTIONS[file] ?? {})) {
      delete (a as Partial<ProseShape>)[key as keyof ProseShape];
      delete (b as Partial<ProseShape>)[key as keyof ProseShape];
    }
    expect(b).toEqual(a);
  });
});

// ---------------------------------------------------------------------------------------
// Source: generated and derived content

describe('content kept in step with the repository', () => {
  test('the conformance tables are the current ones (run `pnpm --filter @rsbuild-plugin-vanilla-extract/website sync`)', () => {
    for (const [file, content] of Object.entries(expectedPartials() as Record<string, string>))
      expect(read(WEBSITE, file), file).toBe(content);
  });

  test('the options page documents every option of PluginVanillaExtractOptions, with its type', () => {
    const index = read(PLUGIN_SRC, 'index.ts');
    const body = /export interface PluginVanillaExtractOptions \{([\s\S]*?)\n\}/.exec(index)?.[1] ?? '';
    const options = [...body.matchAll(/^\s+(\w+)\?:/gm)].map((m) => m[1] as string);
    expect(options).toEqual(['identifiers', 'externals', 'include', 'exclude']);
    const externalsType = /export type LayerExternalsOption = (.*);/.exec(
      read(PLUGIN_SRC, 'externals.ts'),
    )?.[1] as string;
    expect(externalsType).toBeTruthy();
    const types = read(PLUGIN_SRC, 'types.ts');
    const identifierType = /export type IdentifierOption = (.*);/.exec(types)?.[1] as string;
    const argsBody = /export interface IdentifierFunctionArgs \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
    const args = [...argsBody.matchAll(/^\s+(\w+\??): (\w+);/gm)].map((m) => `${m[1]}: ${m[2]};`);
    expect(args.length).toBe(4);
    for (const lang of LANGS) {
      const page = read(DOCS, lang, 'guide/options.mdx');
      for (const option of options) expect(page).toContain(`## \`${option}\` {#${option}}`);
      expect(page).toContain(`\`${identifierType}\``);
      // The label of the type lines: `**Type:**`, translated on the Chinese page.
      const typeLabel = /^- (\*\*[^*\n]+\*\*) `/m.exec(page)?.[1];
      if (lang === 'en') expect(typeLabel).toBe('**Type:**');
      expect(page).toContain(`${typeLabel} \`${externalsType}\``);
      for (const arg of args) expect(page).toContain(`  ${arg}`);
      expect(page).toContain(`'${/PLUGIN_NAME = '([^']+)'/.exec(read(PLUGIN_SRC, 'constants.ts'))?.[1]}'`);
    }
  });
});

// ---------------------------------------------------------------------------------------
// The built site

/** Every href/src of a built page. */
function references(html: string): string[] {
  return [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1] as string);
}

/** The output file a site path resolves to, as a static host serves it. */
function resolveOutput(pathname: string): string | undefined {
  const rel = decodeURIComponent(pathname).replace(/^\//, '');
  const base = path.join(OUT, rel);
  return [base, `${base}.html`, path.join(base, 'index.html')].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
}

const ids = (html: string): Set<string> => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] as string));

describe('built site', () => {
  let pages: string[];
  let buildLog: string;
  let buildMs: number;

  beforeAll(() => {
    // pnpm sets NODE_PATH (resolves every package from anywhere) and Rstest NODE_ENV=test
    // (Rspress would not run its production checks): the build gets neither.
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
    delete env.NODE_PATH;
    delete env.NODE_ENV;
    const bin = path.join(fs.realpathSync(path.join(WEBSITE, 'node_modules/@rspress/core')), 'bin/rspress.js');
    const start = Date.now();
    const r = spawnSync(process.execPath, [bin, 'build'], { cwd: WEBSITE, env, encoding: 'utf8' });
    buildMs = Date.now() - start;
    buildLog = `${r.stdout}${r.stderr}`;
    if (r.status !== 0) throw new Error(`rspress build failed:\n${buildLog}`);
    console.log(`[website] rspress build ${(buildMs / 1000).toFixed(1)}s`);
    pages = files(OUT).filter((f) => f.endsWith('.html'));
  });

  test('builds without errors or warnings about content', () => {
    expect(buildLog).not.toMatch(/\berror\b|Dead link|Dead anchor/i);
  });

  test('every page of the source is a page of the site, in both languages', () => {
    const routes = files(path.join(DOCS, 'en'))
      .filter((f) => /\.mdx?$/.test(f))
      .map((f) => f.replace(/\.mdx?$/, '.html'));
    for (const route of routes) {
      expect(pages).toContain(route);
      expect(pages).toContain(`zh/${route}`);
    }
  });

  test('no internal link, asset or anchor of any page is broken', () => {
    const broken: string[] = [];
    let checked = 0;
    for (const page of pages) {
      const html = read(OUT, page);
      for (const ref of references(html)) {
        if (/^(?:[a-z]+:)?\/\//i.test(ref) || /^(?:mailto|data|javascript):/i.test(ref)) continue;
        const url = new URL(ref, `http://site/${page}`);
        if (url.host !== 'site') continue;
        // Rspress 2.1.5 gives the 404 page a "view as Markdown" link to a file it does not emit.
        if (page === '404.html' && url.pathname === '/404.md') continue;
        checked++;
        const target = url.pathname === `/${page}` ? path.join(OUT, page) : resolveOutput(url.pathname);
        if (!target) {
          broken.push(`${page}: ${ref}`);
          continue;
        }
        const hash = decodeURIComponent(url.hash.slice(1));
        if (hash && target.endsWith('.html') && !ids(fs.readFileSync(target, 'utf8')).has(hash))
          broken.push(`${page}: ${ref} (no element with id "${hash}")`);
      }
    }
    expect(broken).toEqual([]);
    expect(checked).toBeGreaterThan(500);
  });

  test('the edit link of every page points at its source file on the main branch', () => {
    const base = 'https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/edit/main/website/docs/';
    const missing: string[] = [];
    let checked = 0;
    for (const page of pages) {
      for (const [, href] of read(OUT, page).matchAll(/href="(https:\/\/github\.com\/[^"]*\/edit\/[^"]*)"/g)) {
        checked++;
        const rel = (href as string).startsWith(base) ? (href as string).slice(base.length) : undefined;
        if (!rel || !fs.existsSync(path.join(DOCS, rel))) missing.push(`${page}: ${href}`);
      }
    }
    expect(missing).toEqual([]);
    expect(checked).toBeGreaterThan(20);
  });

  test('the Markdown outputs (pages as .md, llms.txt) carry no test attributes or heading ids', () => {
    const outputs = files(OUT).filter((f) => /\.(?:md|txt)$/.test(f));
    expect(outputs.length).toBeGreaterThan(20);
    const leaks = outputs.flatMap((f) =>
      (read(OUT, f).match(/fixture="[^"]*"|file="[^"]*"|\\?\{#[\w-]+\}/g) ?? []).map((m) => `${f}: ${m}`),
    );
    expect(leaks).toEqual([]);
  });

  test('pages in Chinese link to Chinese pages (except the language switch)', () => {
    for (const page of pages.filter((p) => p.startsWith('zh/'))) {
      const self = `/${page.slice(3).replace(/(?:index)?\.html$/, '')}`;
      const english = [...read(OUT, page).matchAll(/<a [^>]*href="(\/(?!zh\/|static\/)[^"#]*)[^"]*"/g)]
        .map((m) => m[1])
        .filter((href) => href !== self);
      expect(english, page).toEqual([]);
    }
  });

  test('the site dogfoods the plugin: .css.ts components and theme pieces reach HTML and CSS', () => {
    const css = files(OUT)
      .filter((f) => f.endsWith('.css'))
      .map((f) => read(OUT, f))
      .join('\n');
    for (const [page, testId] of [
      ['guide/how-it-works.html', 'pipeline'],
      ['zh/guide/how-it-works.html', 'pipeline'],
      ['index.html', 'site-footer'],
      ['zh/guide/options.html', 'site-footer'],
    ] as const) {
      const html = read(OUT, page);
      const cls = new RegExp(`class="(_?[0-9a-z]+)"[^>]*data-testid="${testId}"`).exec(html)?.[1];
      expect(cls, `${testId} in ${page}`).toBeTruthy();
      expect(css).toContain(`.${cls}{`);
    }
    // The global theme for dark mode (theme/tokens.css.ts).
    expect(css).toMatch(/html\.dark\{--ve-site-surface-main:/);
    // Translated text of the diagram (i18n/zh.json).
    expect(read(OUT, 'zh/guide/how-it-works.html')).toContain(zh.pipeline.title);
    expect(read(OUT, 'guide/how-it-works.html')).toContain('How a style file is compiled');
  });
});
