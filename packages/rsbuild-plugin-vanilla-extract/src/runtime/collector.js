// Fresh per importModule execution, like registry.js. The adapter that collects
// what vanilla-extract produces while the style files run.
export function createCollector(getIdentOption) {
  // `compiled`: CSS files that compiled output of other integrations imports (loader.ts).
  const collector = { css: [], localClassNames: [], composed: [], used: [], compiled: [] };
  const adapter = {
    appendCss: (css, fileScope) => {
      collector.css.push({ css, fileScope });
    },
    registerClassName: (c) => {
      collector.localClassNames.push(c);
    },
    registerComposition: (c) => {
      collector.composed.push(c);
    },
    markCompositionUsed: (i) => {
      collector.used.push(i);
    },
    onEndFileScope() {},
    getIdentOption,
  };
  return { collector, adapter };
}
