export const BRANCH: string;
export const REPO_URL: string;
export const NOTES_FILE: string;
export const REQUIRED_FILES: readonly string[];
export const USAGE: string;
export class DevInstallError extends Error {}
export interface DevInstallOptions {
  source: string;
  merges: string[];
  push: boolean;
  note: string;
  branch: string;
  label: string;
  headline: string;
}
export function parseArgs(argv: readonly string[]): DevInstallOptions;
export const BRANCH_NAME: RegExp;
export const LABEL: RegExp;
export function devVersion(masterVersion: string, number: number, label?: string): string;
export function installLink(repoUrl?: string, branch?: string): string;
export const MANIFEST_LIMITS: { readonly commands: number; readonly blocks: number; readonly actions: number };
export function manifestCounts(manifest: unknown): { counts: Record<string, number>; problems: string[] };
export function conflictMessage(ref: string, files: readonly string[]): string;
export function git(cwd: string, args: readonly string[], options?: { fail?: boolean }): { ok: boolean; stdout: string; stderr: string };
export function tmpBase(): string;
export function nextBuildNumber(repo: string, remoteRef?: string): number;
export function mergeRefs(worktree: string, refs: readonly string[]): { ref: string; sha: string }[];
export function homeFolderLeaks(dir: string, home?: string): string[];
export function checkTree(dir: string, home?: string): string[];
export function buildNotes(input: {
  number: number;
  version: string;
  source: string;
  sourceSha: string;
  merged: readonly { ref: string; sha: string }[];
  builtAt: string;
  nodeVersion: string;
  note: string;
  log: string;
  headline?: string;
}): string;
export function main(argv: readonly string[]): Promise<void>;
