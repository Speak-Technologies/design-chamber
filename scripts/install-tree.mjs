// The install tree: the files OpenChamber loads from a git branch, and the zip scripts/pack.mjs
// writes. One list, used by pack.mjs and scripts/dev-install.mjs. .github/workflows/release.yml
// copies the same names in shell (test/package-tree.test.ts keeps all three equal).
export const INCLUDE = ['package.json', 'dist', 'rules', 'LICENSE', 'THIRD-PARTY.md', 'README.md'];
