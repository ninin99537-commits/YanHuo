import { FSWatcher, watch } from 'chokidar';
import HtmlInlineScriptWebpackPlugin from 'html-inline-script-webpack-plugin';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import _ from 'lodash';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';
import { ChildProcess, exec, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import RemarkHTML from 'remark-html';
import { Server } from 'socket.io';
import TerserPlugin from 'terser-webpack-plugin';
import TsconfigPathsPlugin from 'tsconfig-paths-webpack-plugin';
import unpluginAutoImport from 'unplugin-auto-import/webpack';
import { VueUseComponentsResolver, VueUseDirectiveResolver } from 'unplugin-vue-components/resolvers';
import unpluginVueComponents from 'unplugin-vue-components/webpack';
import { VueLoaderPlugin } from 'vue-loader';
import webpack from 'webpack';
import WebpackObfuscator from 'webpack-obfuscator';
const require = createRequire(import.meta.url);
const HTMLInlineCSSWebpackPlugin = require('html-inline-css-webpack-plugin').default;

interface Config {
  port: number;
  entries: Entry[];
}
interface Entry {
  script: string;
  html?: string;
}

/**
 * 构建信息: 打进 bundle 的 commit 短哈希与构建时间(v2.8.5 D2)。
 * 真机上跑的是打包产物, 光看源码分不出用户手上是哪一版 —— 有了它, 启动日志/报错报告就能当场对上号。
 * CI(github actions)里优先用 GITHUB_SHA; 本地取 git; 都没有(纯 tar 包/没装 git)就退化成 unknown。
 */
const 构建信息 = (() => {
  let commit = (process.env.GITHUB_SHA ?? '').slice(0, 7);
  if (!commit) {
    try {
      commit = execSync('git rev-parse --short HEAD', { cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim();
    }
    catch {
      commit = 'unknown';
    }
  }
  const 现在 = new Date();
  const 补 = (n: number) => String(n).padStart(2, '0');
  return {
    commit: commit || 'unknown',
    构建时间: `${现在.getFullYear()}-${补(现在.getMonth() + 1)}-${补(现在.getDate())} ${补(现在.getHours())}:${补(现在.getMinutes())}`,
  };
})();

function parse_entry(script_file: string) {
  const html = path.join(path.dirname(script_file), 'index.html');
  if (fs.existsSync(html)) {
    return { script: script_file, html };
  }
  return { script: script_file };
}

function common_path(lhs: string, rhs: string) {
  const lhs_parts = lhs.split(path.sep);
  const rhs_parts = rhs.split(path.sep);
  for (let i = 0; i < Math.min(lhs_parts.length, rhs_parts.length); i++) {
    if (lhs_parts[i] !== rhs_parts[i]) {
      return lhs_parts.slice(0, i).join(path.sep);
    }
  }
  return lhs_parts.join(path.sep);
}

function glob_script_files() {
  const results: string[] = [];

  fs.globSync(`src/**/index.{ts,tsx,js,jsx}`)
    .filter(
      file => process.env.CI !== 'true' || !fs.readFileSync(path.join(import.meta.dirname, file)).includes('@no-ci'),
    )
    .forEach(file => {
      const file_dirname = path.dirname(file);
      for (const [index, result] of results.entries()) {
        const result_dirname = path.dirname(result);
        const common = common_path(result_dirname, file_dirname);
        if (common === result_dirname) {
          return;
        }
        if (common === file_dirname) {
          results.splice(index, 1, file);
          return;
        }
      }
      results.push(file);
    });

  return results;
}

const config: Config = {
  port: 6621,
  entries: glob_script_files().map(parse_entry),
};

const selected_entry = process.env.TAVERN_ENTRY?.replaceAll('\\', '/');
if (selected_entry) {
  config.entries = config.entries.filter(entry => entry.script.replaceAll('\\', '/') === selected_entry);
  if (config.entries.length === 0) {
    throw new Error(`TAVERN_ENTRY 未找到入口: ${selected_entry}`);
  }
}

let io: Server;
function watch_tavern_helper(compiler: webpack.Compiler) {
  if (compiler.options.watch) {
    if (!io) {
      const port = config.port ?? 6621;
      io = new Server(port, { cors: { origin: '*' } });
      console.info(`\x1b[36m[tavern_helper]\x1b[0m 已启动酒馆监听服务`);
      io.on('connect', socket => {
        console.info(`\x1b[36m[tavern_helper]\x1b[0m 成功连接到酒馆网页 '${socket.id}', 初始化推送...`);
        io.emit('iframe_updated');
        socket.on('disconnect', reason => {
          console.info(`\x1b[36m[tavern_helper]\x1b[0m 与酒馆网页 '${socket.id}' 断开连接: ${reason}`);
        });
      });
    }

    compiler.hooks.done.tap('watch_tavern_helper', () => {
      console.info('\n\x1b[36m[tavern_helper]\x1b[0m 检测到完成编译, 推送更新事件...');
      if (compiler.options.plugins.some(plugin => plugin instanceof HtmlWebpackPlugin)) {
        io.emit('message_iframe_updated');
      } else {
        io.emit('script_iframe_updated');
      }
    });
  }
}

let watcher: FSWatcher;
const dump = () => {
  exec('pnpm dump', { cwd: import.meta.dirname });
  console.info('\x1b[36m[schema_dump]\x1b[0m 已将所有 schema.ts 转换为 schema.json');
};
const dump_debounced = _.debounce(dump, 500, { leading: true, trailing: false });
function schema_dump(compiler: webpack.Compiler) {
  if (!compiler.options.watch) {
    dump_debounced();
    return;
  }
  if (!watcher) {
    watcher = watch('src', {
      awaitWriteFinish: true,
    }).on('all', (_event, path) => {
      if (path.endsWith('schema.ts')) {
        dump_debounced();
      }
    });
  }
}

let child_process: ChildProcess;
const bundle = () => {
  exec('pnpm sync bundle all', { cwd: import.meta.dirname });
  console.info('\x1b[36m[tavern_sync]\x1b[0m 已打包所有配置了的角色卡/世界书/预设');
};
const bundle_debounced = _.debounce(bundle, 500, { leading: true, trailing: false });
function tavern_sync(compiler: webpack.Compiler) {
  if (!compiler.options.watch) {
    bundle_debounced();
    return;
  }
  compiler.hooks.watchRun.tap('watch_tavern_sync', () => {
    if (!child_process) {
      child_process = spawn('pnpm', ['sync', 'watch', 'all', '-f'], {
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: import.meta.dirname,
        env: { ...process.env, FORCE_COLOR: '1' },
      });
      child_process.stdout?.on('data', (data: Buffer) => {
        console.info(
          data
            .toString()
            .trimEnd()
            .split('\n')
            .map(string => (/^\s*$/s.test(string) ? string : `\x1b[36m[tavern_sync]\x1b[0m ${string}`))
            .join('\n'),
        );
      });
      child_process.stderr?.on('data', (data: Buffer) => {
        console.error(
          data
            .toString()
            .trimEnd()
            .split('\n')
            .map(string => (/^\s*$/s.test(string) ? string : `\x1b[36m[tavern_sync]\x1b[0m ${string}`))
            .join('\n'),
        );
      });
      child_process.on('error', error => {
        console.error(`\x1b[31m[tavern_sync]\x1b[0m Error: ${error.message}`);
      });
    }
  });
  compiler.hooks.watchClose.tap('watch_tavern_sync', () => {
    child_process?.kill();
  });
  ['SIGINT', 'SIGTERM'].forEach(signal => {
    process.on(signal, () => {
      child_process?.kill();
    });
  });
}

/**
 * 彼方生产包无损瘦身插件：
 * 1. 基于 AST + 词法作用域把高频 `Vue.<helper>` / `(0, v.<helper>)` 提升到顶层短别名（仅处理未遮蔽引用）；
 * 2. 对无静态 import/export 的纯副作用脚本进行 gzip-9 压缩，套原生 `DecompressionStream('gzip')` + `Blob` ES 模块自解压壳。
 * 仅作用于 `彼方_NPC幕后生命状态系统` 生产构建，开发态与其它项目完全不受影响。
 */
const wpRequire = createRequire(require.resolve('webpack'));
const acornParser = wpRequire('acorn') as {
  parse: (input: string, options: { ecmaVersion: string; sourceType: string }) => any;
};
const vueRuntimeKeys = new Set<string>(Object.keys(require('vue') as Record<string, unknown>));

function hoistVueHelpersAst(code: string): string {
  const ast = acornParser.parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  let vueDecl: { varName: string; declEnd: number } | null = null;
  for (const stmt of ast.body) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) {
      if (d.id?.type === 'Identifier' && d.init?.type === 'Identifier' && d.init.name === 'Vue') {
        vueDecl = { varName: d.id.name, declEnd: d.end };
        break;
      }
    }
    if (vueDecl) break;
  }
  if (!vueDecl) return code;

  const targetVar = vueDecl.varName;
  const occurrences = new Map<string, Array<{ start: number; end: number }>>();
  const record = (prop: string, start: number, end: number) => {
    let list = occurrences.get(prop);
    if (!list) {
      list = [];
      occurrences.set(prop, list);
    }
    list.push({ start, end });
  };

  const collectPatternIds = (pat: any, out: Set<string>) => {
    if (!pat) return;
    switch (pat.type) {
      case 'Identifier': out.add(pat.name); break;
      case 'AssignmentPattern': collectPatternIds(pat.left, out); break;
      case 'RestElement': collectPatternIds(pat.argument, out); break;
      case 'ArrayPattern': for (const e of pat.elements) collectPatternIds(e, out); break;
      case 'ObjectPattern': for (const p of pat.properties) collectPatternIds(p.type === 'RestElement' ? p.argument : p.value, out); break;
    }
  };
  const collectBlockDecls = (stmts: any[], lexicalOnly: boolean, out: Set<string>) => {
    for (const s of stmts) {
      if (!s) continue;
      if (s.type === 'VariableDeclaration' && (!lexicalOnly || s.kind !== 'var')) {
        for (const d of s.declarations) collectPatternIds(d.id, out);
      } else if ((s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') && s.id) {
        out.add(s.id.name);
      }
    }
  };
  const collectVarDeclsDeep = (node: any, out: Set<string>) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') return;
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      for (const d of node.declarations) collectPatternIds(d.id, out);
    }
    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'type') continue;
      const v = node[k];
      if (Array.isArray(v)) for (const x of v) collectVarDeclsDeep(x, out);
      else if (v && typeof v.type === 'string') collectVarDeclsDeep(v, out);
    }
  };

  const parenOwnedByParent = (parent: any, key: string) =>
    (parent?.type === 'IfStatement' && key === 'test') ||
    (parent?.type === 'WhileStatement' && key === 'test') ||
    (parent?.type === 'DoWhileStatement' && key === 'test') ||
    (parent?.type === 'SwitchStatement' && key === 'discriminant') ||
    (parent?.type === 'WithStatement' && key === 'object');

  const walk = (node: any, shadowed: boolean, parent?: any, parentKey = '') => {
    if (!node || typeof node !== 'object') return;
    if (
      !shadowed &&
      node.type === 'SequenceExpression' &&
      node.expressions.length === 2 &&
      node.expressions[0].type === 'Literal' &&
      node.expressions[0].value === 0 &&
      node.expressions[1].type === 'MemberExpression' &&
      !node.expressions[1].computed &&
      !node.expressions[1].optional &&
      node.expressions[1].object.type === 'Identifier' &&
      node.expressions[1].object.name === targetVar &&
      node.expressions[1].property.type === 'Identifier' &&
      vueRuntimeKeys.has(node.expressions[1].property.name)
    ) {
      let s = node.start;
      let e = node.end;
      if (!parenOwnedByParent(parent, parentKey) && code[s - 1] === '(' && code[e] === ')') { s--; e++; }
      record(node.expressions[1].property.name, s, e);
      return;
    }
    if (
      !shadowed &&
      node.type === 'MemberExpression' &&
      !node.computed &&
      !node.optional &&
      node.object.type === 'Identifier' &&
      node.object.name === targetVar &&
      node.property.type === 'Identifier' &&
      vueRuntimeKeys.has(node.property.name)
    ) {
      record(node.property.name, node.start, node.end);
      return;
    }
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      let nextShadowed = shadowed;
      if (!nextShadowed) {
        const local = new Set<string>();
        if (node.id) local.add(node.id.name);
        for (const p of node.params) collectPatternIds(p, local);
        collectVarDeclsDeep(node.body, local);
        if (node.body.type === 'BlockStatement') collectBlockDecls(node.body.body, true, local);
        if (local.has(targetVar)) nextShadowed = true;
      }
      for (const p of node.params) walk(p, nextShadowed, node, 'params');
      walk(node.body, nextShadowed, node, 'body');
      return;
    }
    if (node.type === 'ClassExpression') {
      const nextShadowed = shadowed || node.id?.name === targetVar;
      if (node.superClass) walk(node.superClass, shadowed, node, 'superClass');
      walk(node.body, nextShadowed, node, 'body');
      return;
    }
    if (node.type === 'BlockStatement') {
      let nextShadowed = shadowed;
      if (!nextShadowed) {
        const local = new Set<string>();
        collectBlockDecls(node.body, true, local);
        if (local.has(targetVar)) nextShadowed = true;
      }
      for (const s of node.body) walk(s, nextShadowed, node, 'body');
      return;
    }
    if (node.type === 'SwitchStatement') {
      walk(node.discriminant, shadowed, node, 'discriminant');
      let nextShadowed = shadowed;
      if (!nextShadowed) {
        const local = new Set<string>();
        for (const c of node.cases) collectBlockDecls(c.consequent, true, local);
        if (local.has(targetVar)) nextShadowed = true;
      }
      for (const c of node.cases) walk(c, nextShadowed, node, 'cases');
      return;
    }
    if (node.type === 'CatchClause') {
      let nextShadowed = shadowed;
      if (!nextShadowed && node.param) {
        const local = new Set<string>();
        collectPatternIds(node.param, local);
        if (local.has(targetVar)) nextShadowed = true;
      }
      walk(node.body, nextShadowed, node, 'body');
      return;
    }
    if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
      let nextShadowed = shadowed;
      const init = node.init || node.left;
      if (!nextShadowed && init?.type === 'VariableDeclaration' && init.kind !== 'var') {
        const local = new Set<string>();
        for (const d of init.declarations) collectPatternIds(d.id, local);
        if (local.has(targetVar)) nextShadowed = true;
      }
      for (const k of Object.keys(node)) {
        if (k === 'start' || k === 'end' || k === 'type') continue;
        const v = node[k];
        if (Array.isArray(v)) for (const x of v) walk(x, nextShadowed, node, k);
        else if (v && typeof v.type === 'string') walk(v, nextShadowed, node, k);
      }
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'type') continue;
      if (node.type === 'AssignmentExpression' && k === 'left') continue;
      if (node.type === 'UpdateExpression' && k === 'argument') continue;
      if (node.type === 'VariableDeclarator' && k === 'id') continue;
      if (node.type === 'UnaryExpression' && node.operator === 'delete' && k === 'argument') continue;
      const v = node[k];
      if (Array.isArray(v)) for (const x of v) walk(x, shadowed, node, k);
      else if (v && typeof v.type === 'string') walk(v, shadowed, node, k);
    }
  };

  for (const stmt of ast.body) walk(stmt, false, ast, 'body');

  const hot = [...occurrences.entries()]
    .map(([prop, list]) => [prop, list.filter(x => x.start > vueDecl!.declEnd)] as const)
    .filter(([, list]) => list.length >= 3)
    .sort((a, b) => b[1].length - a[1].length);
  if (hot.length === 0) return code;

  const usedIds = new Set<string>();
  for (const m of code.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) usedIds.add(m[0]);

  const decls: string[] = [];
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const isIdChar = (ch: string | undefined) => !!ch && /[A-Za-z0-9_$]|[^\x00-\x7f]/.test(ch);
  let seq = 0;
  for (const [prop, list] of hot) {
    let alias: string;
    do { alias = '$V' + (seq++).toString(36); } while (usedIds.has(alias));
    usedIds.add(alias);
    decls.push(`${alias}=${targetVar}.${prop}`);
    for (const loc of list) {
      const prefix = isIdChar(code[loc.start - 1]) ? ' ' : '';
      const suffix = isIdChar(code[loc.end]) ? ' ' : '';
      edits.push({ start: loc.start, end: loc.end, text: `${prefix}${alias}${suffix}` });
    }
  }
  edits.push({ start: vueDecl.declEnd, end: vueDecl.declEnd, text: ',' + decls.join(',') });
  edits.sort((a, b) => b.start - a.start);

  let out = code;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  acornParser.parse(out, { ecmaVersion: 'latest', sourceType: 'module' });
  return out;
}

function createBiFangSlimPlugin(): webpack.WebpackPluginInstance {
  return {
    apply(compiler: webpack.Compiler) {
      compiler.hooks.thisCompilation.tap('BiFangSlimPlugin', compilation => {
        compilation.hooks.processAssets.tap(
          {
            name: 'BiFangSlimPlugin',
            stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE,
          },
          assets => {
            for (const name of Object.keys(assets)) {
              if (!name.endsWith('.js')) continue;
              const raw = assets[name].source().toString();
              const bannerMatch = raw.match(/^(\/\*![\s\S]*?\*\/\r?\n?)/);
              const banner = bannerMatch ? bannerMatch[1].trimEnd() + '\n' : '';
              let body = bannerMatch ? raw.slice(bannerMatch[1].length) : raw;
              body = body.replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]+\s*$/, '');

              // 1. AST 提升高频 Vue helper
              const hoisted = hoistVueHelpersAst(body);
              const ast = acornParser.parse(hoisted, { ecmaVersion: 'latest', sourceType: 'module' });
              const hasStaticModuleIo = ast.body.some(
                (n: any) => typeof n.type === 'string' && (n.type.startsWith('Import') || n.type.startsWith('Export')),
              );
              if (hasStaticModuleIo) {
                compilation.updateAsset(name, new webpack.sources.RawSource(banner + hoisted));
                continue;
              }

              // 2. gzip-9 无损压缩 + 原生 DecompressionStream 自解压 ESM 壳
              const b64 = zlib.gzipSync(Buffer.from(hoisted, 'utf8'), { level: 9 }).toString('base64');
              const wrapped =
                `${banner}const d=atob('${b64}'),n=d.length,u=new Uint8Array(n);` +
                `for(let i=0;i<n;i++)u[i]=d.charCodeAt(i);` +
                `const c=await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text(),` +
                `o=URL.createObjectURL(new Blob([c],{type:'text/javascript'}));` +
                `try{await import(o)}finally{URL.revokeObjectURL(o)}export{};\n`;
              acornParser.parse(wrapped, { ecmaVersion: 'latest', sourceType: 'module' });
              compilation.updateAsset(name, new webpack.sources.RawSource(wrapped));
            }
          },
        );
      });
    },
  };
}

function parse_configuration(entry: Entry): (_env: any, argv: any) => webpack.Configuration {
  const should_obfuscate = fs
    .readFileSync(path.join(import.meta.dirname, entry.script), 'utf-8')
    .includes('@obfuscate');
  const script_filepath = path.parse(entry.script);

  return (_env, argv) => {
    const isProd = argv.mode === 'production';
    const isBiFangProd =
      isProd &&
      !should_obfuscate &&
      entry.html === undefined &&
      entry.script.replaceAll('\\', '/').includes('/彼方_NPC幕后生命状态系统/');
    return {
    experiments: {
      outputModule: true,
    },
    devtool: isBiFangProd ? false : isProd ? 'source-map' : 'eval-source-map',
    watchOptions: {
      // 编辑器/工具的原子写会在源码旁留下 .xxx.tmpdir/ 临时目录，里面的文件经常被锁住；
      // chokidar 去 watch 它就会 EBUSY 崩掉（dev 服务跟着一起退）。临时文件一律不看。
      ignored: ['**/dist', '**/node_modules', '**/.*.tmpdir/**', '**/*.tmp'],
    },
    entry: path.join(import.meta.dirname, entry.script),
    target: 'browserslist',
    output: {
      devtoolNamespace: 'tavern_helper_template',
      devtoolModuleFilenameTemplate: info => {
        const resource_path = decodeURIComponent(info.resourcePath.replace(/^\.\//, ''));
        const is_direct = info.allLoaders === '';
        const is_vue_script =
          resource_path.match(/\.vue$/) &&
          info.query.match(/\btype=script\b/) &&
          !info.allLoaders.match(/\bts-loader\b/);

        return `${is_direct === true ? 'src' : 'webpack'}://${info.namespace}/${resource_path}${is_direct || is_vue_script ? '' : '?' + info.hash}`;
      },
      filename: `${script_filepath.name}.js`,
      path: path.join(
        import.meta.dirname,
        'dist',
        path.relative(import.meta.dirname, script_filepath.dir).replace(/^[^\\/]+[\\/]/, ''),
      ),
      chunkFilename: `${script_filepath.name}.[contenthash].chunk.js`,
      asyncChunks: true,
      clean: true,
      publicPath: '',
      library: {
        type: 'module',
      },
    },
    module: {
      rules: [
        {
          test: /\.vue$/,
          use: {
            loader: 'vue-loader',
            options: isBiFangProd ? { compilerOptions: { comments: false } } : {},
          },
          exclude: /node_modules/,
        },
        {
          oneOf: [
            {
              test: /\.tsx?$/,
              loader: 'ts-loader',
              options: {
                transpileOnly: true,
                onlyCompileBundledFiles: true,
                compilerOptions: {
                  noUnusedLocals: false,
                  noUnusedParameters: false,
                },
              },
              resourceQuery: /raw/,
              type: 'asset/source',
              exclude: /node_modules/,
            },
            {
              test: /\.(sa|sc)ss$/,
              use: [
                { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                { loader: 'sass-loader', options: { sourceMap: !isProd } },
              ],
              resourceQuery: /raw/,
              type: 'asset/source',
              exclude: /node_modules/,
            },
            {
              test: /\.css$/,
              use: [{ loader: 'postcss-loader', options: { sourceMap: !isProd } }],
              resourceQuery: /raw/,
              type: 'asset/source',
              exclude: /node_modules/,
            },
            {
              resourceQuery: /raw/,
              type: 'asset/source',
              exclude: /node_modules/,
            },
            {
              test: /\.tsx?$/,
              loader: 'ts-loader',
              options: {
                transpileOnly: true,
                onlyCompileBundledFiles: true,
                compilerOptions: {
                  noUnusedLocals: false,
                  noUnusedParameters: false,
                },
              },
              resourceQuery: /url/,
              type: 'asset/inline',
              exclude: /node_modules/,
            },
            {
              test: /\.(sa|sc)ss$/,
              use: [
                { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                { loader: 'sass-loader', options: { sourceMap: !isProd } },
              ],
              resourceQuery: /url/,
              type: 'asset/inline',
              exclude: /node_modules/,
            },
            {
              test: /\.css$/,
              use: [{ loader: 'postcss-loader', options: { sourceMap: !isProd } }],
              resourceQuery: /url/,
              type: 'asset/inline',
              exclude: /node_modules/,
            },
            {
              resourceQuery: /url/,
              type: 'asset/inline',
              exclude: /node_modules/,
            },
            {
              test: /\.tsx?$/,
              loader: 'ts-loader',
              options: {
                transpileOnly: true,
                onlyCompileBundledFiles: true,
                compilerOptions: {
                  noUnusedLocals: false,
                  noUnusedParameters: false,
                },
              },
              exclude: /node_modules/,
            },
            {
              test: /\.html$/,
              use: 'html-loader',
              exclude: /node_modules/,
            },
            {
              test: /\.md$/,
              use: [
                {
                  loader: 'html-loader',
                },
                {
                  loader: 'remark-loader',
                  options: {
                    remarkOptions: {
                      plugins: [RemarkHTML],
                    },
                  },
                },
              ],
            },
            {
              test: /\.ya?ml$/,
              loader: 'yaml-loader',
              options: { asStream: true },
              resourceQuery: /stream/,
            },
            {
              test: /\.ya?ml$/,
              loader: 'yaml-loader',
            },
          ].concat(
            entry.html === undefined
              ? ([
                  {
                    test: /\.vue\.s(a|c)ss$/,
                    use: [
                      { loader: 'vue-style-loader', options: { ssrId: true } },
                      { loader: 'css-loader', options: { url: false, sourceMap: !isProd } },
                      { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                      { loader: 'sass-loader', options: { sourceMap: !isProd } },
                    ],
                    exclude: /node_modules/,
                  },
                  {
                    test: /\.vue\.css$/,
                    use: [
                      { loader: 'vue-style-loader', options: { ssrId: true } },
                      { loader: 'css-loader', options: { url: false, sourceMap: !isProd } },
                      { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                    ],
                    exclude: /node_modules/,
                  },
                  {
                    test: /\.s(a|c)ss$/,
                    use: [
                      'style-loader',
                      { loader: 'css-loader', options: { url: false, sourceMap: !isProd } },
                      { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                      { loader: 'sass-loader', options: { sourceMap: !isProd } },
                    ],
                    exclude: /node_modules/,
                  },
                  {
                    test: /\.css$/,
                    use: [
                      'style-loader',
                      { loader: 'css-loader', options: { url: false, sourceMap: !isProd } },
                      { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                    ],
                    exclude: /node_modules/,
                  },
                ] as any[])
              : ([
                  {
                    test: /\.s(a|c)ss$/,
                    use: [
                      MiniCssExtractPlugin.loader,
                      { loader: 'css-loader', options: { url: false, sourceMap: !isProd } },
                      { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                      { loader: 'sass-loader', options: { sourceMap: !isProd } },
                    ],
                    exclude: /node_modules/,
                  },
                  {
                    test: /\.css$/,
                    use: [
                      MiniCssExtractPlugin.loader,
                      { loader: 'css-loader', options: { url: false, sourceMap: !isProd } },
                      { loader: 'postcss-loader', options: { sourceMap: !isProd } },
                    ],
                    exclude: /node_modules/,
                  },
                ] as any[]),
          ),
        },
      ],
    },
    resolve: {
      extensions: ['.ts', '.js', '.tsx', '.jsx', '.css'],
      plugins: [
        new TsconfigPathsPlugin({
          extensions: ['.ts', '.js', '.tsx', '.jsx'],
          configFile: path.join(import.meta.dirname, 'tsconfig.json'),
        }),
      ],
      alias: {},
    },
    plugins: (entry.html === undefined
      ? [new MiniCssExtractPlugin()]
      : [
          new HtmlWebpackPlugin({
            template: path.join(import.meta.dirname, entry.html),
            filename: path.parse(entry.html).base,
            scriptLoading: 'module',
            cache: false,
          }),
          new HtmlInlineScriptWebpackPlugin(),
          new MiniCssExtractPlugin(),
          new HTMLInlineCSSWebpackPlugin({
            styleTagFactory({ style }: { style: string }) {
              return `<style>${style}</style>`;
            },
          }),
        ]
    )
      .concat(
        { apply: watch_tavern_helper },
        ...(selected_entry ? [] : [{ apply: schema_dump }, { apply: tavern_sync }]),
        new VueLoaderPlugin(),
        unpluginAutoImport({
          dts: true,
          dtsMode: 'overwrite',
          imports: [
            'vue',
            'pinia',
            '@vueuse/core',
            { from: 'dedent', imports: [['default', 'dedent']] },
            { from: 'klona', imports: ['klona'] },
            { from: 'vue-final-modal', imports: ['useModal'] },
            { from: 'zod', imports: ['z'] },
            { from: 'type-fest', imports: [['*', 'TypeFest']], type: true },
          ],
        }),
        unpluginVueComponents({
          dts: true,
          syncMode: 'overwrite',
          // globs: ['src/panel/component/*.vue'],
          resolvers: [VueUseComponentsResolver(), VueUseDirectiveResolver()],
        }),
        new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
        new webpack.DefinePlugin({
          __VUE_OPTIONS_API__: JSON.stringify(false),
          __VUE_PROD_DEVTOOLS__: JSON.stringify(false),
          __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: JSON.stringify(false),
          // v2.8.5 D2: 构建那一刻的 commit 与时间, 进启动日志/报错报告(见 src/烟火_世界运转/版本.ts)
          __构建信息__: JSON.stringify(构建信息),
        }),
      )
      .concat(
        should_obfuscate
          ? [
              new WebpackObfuscator({
                controlFlowFlattening: true,
                numbersToExpressions: true,
                selfDefending: true,
                simplify: true,
                splitStrings: true,
                seed: 1,
              }),
            ]
          : [],
      )
      .concat(
        isBiFangProd ? [createBiFangSlimPlugin()] : [],
      ),
    optimization: {
      minimize: true,
      minimizer: [
        argv.mode === 'production'
          ? new TerserPlugin({
              terserOptions: isBiFangProd
                ? {
                    ecma: 2020,
                    compress: { ecma: 2020, passes: 2 },
                    format: { quote_style: 1 },
                    mangle: { reserved: ['_', 'toastr', 'YAML', '$', 'z'] },
                  }
                : { format: { quote_style: 1 }, mangle: { reserved: ['_', 'toastr', 'YAML', '$', 'z'] } },
            })
          : new TerserPlugin({
              extractComments: false,
              terserOptions: {
                format: { beautify: true, indent_level: 2 },
                compress: false,
                mangle: false,
              },
            }),
      ],
      splitChunks: {
        chunks: 'async',
        minSize: 20000,
        minChunks: 1,
        maxAsyncRequests: 30,
        maxInitialRequests: 30,
        cacheGroups: {
          vendor: {
            name: 'vendor',
            test: /[\\/]node_modules[\\/]/,
            priority: -10,
          },
          default: {
            name: 'default',
            minChunks: 2,
            priority: -20,
            reuseExistingChunk: true,
          },
        },
      },
    },
    externals: ({ context, request }, callback) => {
      if (!context || !request) {
        return callback();
      }

      if (
        request.startsWith('-') ||
        request.startsWith('.') ||
        request.startsWith('/') ||
        request.startsWith('!') ||
        request.startsWith('http') ||
        request.startsWith('@/') ||
        request.startsWith('@util/') ||
        path.isAbsolute(request) ||
        fs.existsSync(path.join(context, request)) ||
        fs.existsSync(request)
      ) {
        return callback();
      }

      if (
        ['vue', 'vue-router'].every(key => request !== key) &&
        ['pixi', 'react', 'vue'].some(key => request.includes(key))
      ) {
        return callback();
      }
      // 随包发布的四条: 以前它们和下面的 sass 一样走 CDN(module-import), 产物头部因此带着
      // `import ... from 'https://testingcf.jsdelivr.net/...'` —— 运行时去公网取。
      // 用户机器上没有外网、或 jsdelivr 不可达时, 整个插件连加载都过不去(不是某个功能坏,
      // 是脚本文件解析失败), 所以这些必须打进产物。
      // 只放这几条: vue/jquery/lodash/toastr/yaml/zod 由酒馆页面以全局变量提供, 不能打进包
      // (打进来会有两份实例, 与页面上的那份互不相认)。
      const 随包发布 = new Set(['pinia', 'klona', 'json5', 'sortablejs']);
      if (随包发布.has(request)) {
        return callback();
      }
      const global = {
        jquery: '$',
        lodash: '_',
        showdown: 'showdown',
        toastr: 'toastr',
        vue: 'Vue',
        'vue-router': 'VueRouter',
        yaml: 'YAML',
        zod: 'z',
      };
      if (request in global) {
        return callback(null, 'var ' + global[request as keyof typeof global]);
      }
      const cdn = {
        sass: 'https://jspm.dev/sass',
      };
      return callback(
        null,
        'module-import ' + (cdn[request as keyof typeof cdn] ?? `https://testingcf.jsdelivr.net/npm/${request}/+esm`),
      );
    },
    };
  };
}

export default config.entries.map(parse_configuration);
