import path from 'node:path';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'plugins/configurator/index': 'src/plugins/configurator/index.ts',
    'plugins/exporter/index': 'src/plugins/exporter/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  splitting: true,
  injectStyle: true,
  minify: true,
  esbuildPlugins: [
    {
      name: 'css-side-effects',
      setup(build) {
        build.onResolve({ filter: /\.css$/ }, (args) => ({
          path: path.resolve(args.resolveDir, args.path),
          sideEffects: true,
        }));
      },
    },
  ],
});
