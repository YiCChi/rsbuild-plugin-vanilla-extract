import { useLang } from '@rspress/core/runtime';

import zh from '../i18n/zh.json' with { type: 'json' };

import * as s from './pipeline.css';

type Kind = keyof typeof s.step;
interface Text {
  label: string;
  note: string;
}
interface Step extends Text {
  kind: Kind;
  code: string;
  inner?: Array<{ code: string; note: string }>;
}
interface Diagram {
  steps: Step[];
  caption: string;
  title: string;
}

// The evaluation of one style file, as packages/rsbuild-plugin-vanilla-extract/src does it.
const EN: Diagram = {
  title: 'How a style file is compiled',
  caption:
    'One style file in the main compilation. The dashed box is the evaluation layer: the same compilation, with its own module rules.',
  steps: [
    {
      kind: 'main',
      label: '1 · Main compilation',
      code: "import { button } from './button.css'",
      note: "Your code imports a style file. The plugin's main loader (enforce: 'pre') receives its source.",
    },
    {
      kind: 'layer',
      label: "2 · importModule, layer 'vanilla-extract'",
      code: "this.importModule('<plugin>/runtime/entry.js?ve-entry&file=button.css.ts', { layer: 'vanilla-extract' })",
      note: 'Rspack builds and runs this graph in the same compilation, with a fresh module cache per run.',
      inner: [
        { code: 'entry.js?ve-setup', note: 'setAdapter(collector): style() calls register CSS here' },
        {
          code: 'button.css.ts',
          note: "setFileScope(...) added; with identifiers 'debug' (the development default), registers its exports",
        },
        {
          code: "theme.css.ts, tokens.ts, '@/alias'",
          note: 'compiled by the layer’s own rules (SWC with your parser settings, JSON)',
        },
        { code: 'logo.svg', note: 'a placeholder string for the asset, turned into a real import or url() later' },
        { code: '@vanilla-extract/css', note: 'external: the one Node instance the plugin also uses' },
        { code: 'entry.js?ve-teardown', note: 'removeAdapter()' },
      ],
    },
    {
      kind: 'main',
      label: '3 · Main loader',
      code: "rename (identifiers 'debug') → group by file scope → transformCss",
      note: 'Debug names come from the exports, applied to the structured CSS before it is serialized.',
    },
    {
      kind: 'output',
      label: '4 · Module code',
      code: 'export const button = "button_button__…"; import "<scope>.vanilla.css!=!<plugin>/css-loader.js?key=…&hash=…!<scope>"',
      note: 'The exports, and one virtual CSS import per file scope, named by a hash of its CSS.',
    },
    {
      kind: 'output',
      label: "5 · Rsbuild's CSS pipeline",
      code: 'Lightning CSS → CssExtractRspackPlugin',
      note: 'The virtual CSS module is handled like any .css file: transforms, extraction, HMR, minification.',
    },
  ],
};

/** The same diagram in Chinese: the text comes from i18n/zh.json, the code from EN. */
const ZH: Diagram = {
  title: zh.pipeline.title,
  caption: zh.pipeline.caption,
  steps: EN.steps.map((step, i) => {
    const text = zh.pipeline.steps[i] as Text & { inner?: string[] };
    return {
      ...step,
      label: text.label,
      note: text.note,
      inner: step.inner?.map((item, j) => ({ ...item, note: text.inner?.[j] ?? item.note })),
    };
  }),
};

export function Pipeline() {
  const lang = useLang();
  const { steps, caption, title } = lang === 'zh' ? ZH : EN;
  return (
    <figure className={s.figure} aria-label={title} data-testid="pipeline">
      <ol className={s.list}>
        {steps.map((step) => (
          <li key={step.label} className={s.step[step.kind]}>
            <span className={s.label}>{step.label}</span>
            <code className={s.code}>{step.code}</code>
            <span className={s.note}>{step.note}</span>
            {step.inner && (
              <ul className={s.inner}>
                {step.inner.map((item) => (
                  <li key={item.code} className={s.innerItem}>
                    <code className={s.code}>{item.code}</code>
                    <span className={s.note}>{item.note}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <figcaption className={s.caption}>{caption}</figcaption>
    </figure>
  );
}
