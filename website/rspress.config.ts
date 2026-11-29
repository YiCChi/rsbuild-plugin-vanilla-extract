import fs from 'node:fs';
import path from 'node:path';

import { defineConfig, type RspressPlugin } from '@rspress/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

import zh from './i18n/zh.json' with { type: 'json' };

/**
 * Rspress also writes every page as Markdown (`<page>.md`, `llms.txt`, `llms-full.txt`),
 * from the MDX source: there, heading ids (`{#id}`, escaped) and the code block attributes
 * this repository's tests use (`fixture="…"`, `file="<root>/…"`) would show. Removed after
 * the build; tests/site.test.ts checks the output.
 */
export function cleanMarkdown(text: string): string {
  return text
    .replace(/[ \t]*\\?\{#[\w-]+\}/g, '')
    .replace(/^(```\w*[^\n]*?)[ \t]+(?:fixture|file)="[^"]*"/gm, '$1')
    .replace(/^(```\w*[^\n]*?)[ \t]+(?:fixture|file)="[^"]*"/gm, '$1');
}

const REPO = 'https://github.com/YiCChi/rsbuild-plugin-vanilla-extract';

const cleanMarkdownOutput = (): RspressPlugin => ({
  name: 'clean-markdown-output',
  afterBuild(config) {
    const out = path.resolve(config.outDir ?? 'doc_build');
    for (const e of fs.readdirSync(out, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !/\.(?:md|txt)$/.test(e.name)) continue;
      const file = path.join(e.parentPath, e.name);
      const text = fs.readFileSync(file, 'utf8');
      const clean = cleanMarkdown(text);
      if (clean !== text) fs.writeFileSync(file, clean);
    }
  },
});

// The site dogfoods the plugin: theme/ and components/ are styled with .css.ts files.
export default defineConfig({
  root: 'docs',
  title: 'rsbuild-plugin-vanilla-extract',
  description: 'vanilla-extract for Rsbuild, evaluated in the Rspack compilation. No Babel, no esbuild.',
  lang: 'en',
  locales: [
    {
      lang: 'en',
      label: 'English',
      title: 'rsbuild-plugin-vanilla-extract',
      description: 'vanilla-extract for Rsbuild, evaluated in the Rspack compilation. No Babel, no esbuild.',
    },
    {
      lang: 'zh',
      // The Chinese text of the site's own components and of this locale: i18n/zh.json.
      label: zh.locale.label,
      title: 'rsbuild-plugin-vanilla-extract',
      description: zh.locale.description,
    },
  ],
  // First-time visitors of the English pages go to their browser's language; a link to a
  // Chinese page stays Chinese.
  route: { localeRedirect: 'only-default-lang' },
  markdown: {
    // Rspress checks both by default in production builds; stated here because
    // tests/site.test.ts relies on it for links in Markdown.
    link: { checkDeadLinks: true, checkAnchors: true },
  },
  themeConfig: {
    enableContentAnimation: false,
    socialLinks: [{ icon: 'github', mode: 'link', content: REPO }],
    // Page paths are relative to `root` (`en/guide/….mdx`).
    editLink: { docRepoBaseUrl: `${REPO}/edit/main/website/docs` },
  },
  plugins: [cleanMarkdownOutput()],
  builderConfig: {
    plugins: [pluginVanillaExtract()],
  },
});
