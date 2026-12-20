// A design system that lives in a project repo, as the handoff names it (documentation/specs/
// phase-3-technical.md AD-13 B16-2; requirement spec item 16, the HANDOFF.md row and the repo-backed edge
// case; KI-50). Read only, from the system store (the system's state and its tokens), never the repo:
// the service never writes a project repo, and this reads nothing there either.
//
// HANDOFF.md names where the system lives as the repo's folder name and a repo-relative folder, never an
// absolute path. When the repo is the project the coder works in, the system's tokens join the token map
// as a second, named source.

import path from 'node:path';

import type { SystemDetail, SystemState } from '../../shared/types.ts';
import { isInsideOrEqual } from '../paths.ts';
import type { ProjectToken } from './token-map.ts';

export type RepoSystem = {
  /** The repo's realpath at adoption (compared, never written into the bundle). */
  directory: string;
  /** The repo's folder name. */
  repo: string;
  /** Repo-relative folder of the system, `/` separators; empty for the repo root. */
  folder: string;
  /** The system's tokens as the store reads them (its snapshot of the repo), light values. */
  tokens: { name: string; light: string | null }[];
};

export type RepoSystemReader = (systemId: string) => Promise<RepoSystem | null>;

/** The repo-backed system behind a design's copy, or null (an internal system, a gone or unreadable one). */
export const readRepoSystem = (systems: { readState(id: string): Promise<SystemState>; detail(id: string): Promise<SystemDetail> }): RepoSystemReader => async (systemId) => {
  try {
    const state = await systems.readState(systemId);
    const home = state.home;
    if (home === undefined || home.kind !== 'repo') return null;
    const folder = home.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const detail = await systems.detail(systemId).catch(() => null);
    const tokens = (detail?.tokens ?? []).map((token) => ({ name: token.name, light: token.light?.text ?? null }));
    return { directory: home.directory, repo: path.basename(home.directory), folder, tokens };
  } catch {
    return null; // no such system any more: the handoff still names it from the copy
  }
};

/**
 * The system's folder relative to the chosen project (`/` separators, trailing `/`; `./` for the project
 * root) when its repo is the project or a folder inside it, else null (its tokens are then not a source).
 */
export const folderInProject = (system: Pick<RepoSystem, 'directory' | 'folder'>, projectReal: string): string | null => {
  if (!isInsideOrEqual(projectReal, system.directory)) return null;
  const rel = [path.relative(projectReal, system.directory).split(path.sep).join('/'), system.folder].filter((part) => part !== '').join('/');
  return rel === '' ? './' : `${rel}/`;
};

/** The system's tokens as a second, named source of the token map (`matchTokens`). */
export const systemTokensOf = (system: RepoSystem, folder: string): ProjectToken[] => system.tokens.map((token) => ({ name: token.name, light: token.light, file: folder, system: true }));

/** "design-system/ in shop-web" (the folder relative to its repo, then the repo's name). */
export const locationOf = (system: Pick<RepoSystem, 'repo' | 'folder'>): string => (system.folder === '' ? `the root of ${system.repo}` : `${system.folder}/ in ${system.repo}`);
