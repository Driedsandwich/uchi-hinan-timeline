import {execFileSync, spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, expect, it} from 'vitest';

let parent: string;
let root: string;
let script: string;
let sourceZip: string;
let verificationZip: string;

function track(...paths: string[]) {
  execFileSync('git', ['-C', root, 'add', '--', ...paths]);
}

function entries(path: string): string[] {
  return JSON.parse(execFileSync('python3', ['-c',
    'import json, sys, zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', path
  ], {encoding: 'utf8'}));
}

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'uchi-package-'));
  root = join(parent, 'repo');
  script = join(root, 'scripts', 'package-source.py');
  sourceZip = join(parent, 'uchi-timeline-source.zip');
  verificationZip = join(parent, 'uchi-timeline-verification.zip');
  mkdirSync(join(root, 'scripts'), {recursive: true});
  execFileSync('git', ['-C', root, 'init', '-q']);
  copyFileSync('scripts/package-source.py', script);
  writeFileSync(join(root, '.gitignore'), '*.local\n.vercel/\n');
  writeFileSync(join(root, 'guide.md'), '案内');
  track('.gitignore', 'guide.md', 'scripts/package-source.py');
});

afterEach(() => rmSync(parent, {recursive: true, force: true}));

it('配布ZIPは追跡ファイルと生成した一覧だけを収める', () => {
  writeFileSync(join(root, 'notes.local'), '手元のメモ');
  writeFileSync(join(root, 'draft.txt'), '下書き');
  writeFileSync(join(parent, 'DELIVERY.md'), '作業メモ');
  mkdirSync(join(root, 'docs', 'results'), {recursive: true});
  writeFileSync(join(root, 'docs', 'results', 'checked.txt'), '検証結果');
  writeFileSync(join(root, 'docs', 'results', 'draft.txt'), '検証の下書き');
  track('docs/results/checked.txt');
  execFileSync('python3', [script]);
  expect(entries(sourceZip).sort()).toEqual([
    'uchi-timeline/.gitignore', 'uchi-timeline/SOURCE-MANIFEST.json',
    'uchi-timeline/docs/results/checked.txt', 'uchi-timeline/guide.md',
    'uchi-timeline/scripts/package-source.py'
  ]);
  expect(entries(verificationZip)).toEqual(['docs/results/checked.txt']);
});

it.each(['.env.sample', '.vercel/info.txt', 'example.pem'])('秘密用の名前 %s が追跡されていれば配布ZIPを作らない', path => {
  if (path.startsWith('.vercel/')) mkdirSync(join(root, '.vercel'));
  writeFileSync(join(root, path), '配布対象の試験用メモ');
  execFileSync('git', ['-C', root, 'add', '-f', '--', path]);
  expect(spawnSync('python3', [script]).status).not.toBe(0);
  expect(existsSync(sourceZip)).toBe(false);
  expect(existsSync(verificationZip)).toBe(false);
});

it('追跡されたシンボリックリンクがあれば配布ZIPを作らない', () => {
  symlinkSync('guide.md', join(root, 'guide-copy.md'));
  track('guide-copy.md');
  expect(spawnSync('python3', [script]).status).not.toBe(0);
  expect(existsSync(sourceZip)).toBe(false);
  expect(existsSync(verificationZip)).toBe(false);
});

it.each(['案内\\別紙.md', 'C:guide.md', '案内\n別紙.md'])('配布ZIPに使えない名前 %j を受け付けない', path => {
  writeFileSync(join(root, path), '配布対象の試験用メモ');
  track(path);
  expect(spawnSync('python3', [script]).status).not.toBe(0);
  expect(existsSync(sourceZip)).toBe(false);
  expect(existsSync(verificationZip)).toBe(false);
});

it.each(['source', 'verification'])('配布ZIPの出力先 %s がリンクなら書き出さない', kind => {
  const target = kind === 'source' ? sourceZip : verificationZip;
  const other = kind === 'source' ? verificationZip : sourceZip;
  symlinkSync(join(root, 'guide.md'), target);
  expect(spawnSync('python3', [script]).status).not.toBe(0);
  expect(lstatSync(target).isSymbolicLink()).toBe(true);
  expect(existsSync(other)).toBe(false);
});

it('配布元のディレクトリはリンクをたどらずに開く', () => {
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'guide.md'), '案内');
  track('docs/guide.md');
  renameSync(join(root, 'docs'), join(root, 'notes'));
  symlinkSync('notes', join(root, 'docs'));
  expect(spawnSync('python3', [script]).status).not.toBe(0);
  expect(existsSync(sourceZip)).toBe(false);
  expect(existsSync(verificationZip)).toBe(false);
});

it('日本語の名前と内容を両方の配布ZIPに収める', () => {
  const path = 'docs/results/確認結果.txt';
  mkdirSync(join(root, 'docs', 'results'), {recursive: true});
  writeFileSync(join(root, path), '確認済み');
  track(path);
  execFileSync('python3', [script]);
  for (const [zip, member] of [[sourceZip, `uchi-timeline/${path}`], [verificationZip, path]]) {
    expect(execFileSync('python3', ['-c',
      'import sys, zipfile; print(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode())', zip, member
    ], {encoding: 'utf8'}).trim()).toBe('確認済み');
  }
});
