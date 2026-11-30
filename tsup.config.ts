import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Options } from 'tsup';

export default defineConfig((): Options[] => {
  // Clean dist once synchronously before tsup runs the two configs in parallel,
  // preventing the first config's clean step from racing with the React build's outputs/DTS.
  fs.rmSync(path.resolve(process.cwd(), 'dist'), {
    recursive: true,
    force: true,
  });

  return [
    {
      entry: {
        index: 'src/index.ts',
        'plugins/configurator/index': 'src/plugins/configurator/index.ts',
        'plugins/exporter/index': 'src/plugins/exporter/index.ts',
      },
      format: ['esm', 'cjs'],
      dts: true,
      clean: false,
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
    },
    {
      entry: {
        'plugins/react/index': 'src/plugins/react/index.ts',
      },
      clean: false,
      format: ['esm', 'cjs'],
      dts: true,
      splitting: false,
      minify: true,
      banner: {
        js: '"use client";',
      },
      external: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        'nanosheet',
        'nanosheet/configurator',
        'nanosheet/exporter',
      ],
    },
  ];
});
