// The layered layout (documentation/specs/phase-4-whiteboard-technical.md AD-6 `flow-*`, AD-24): boxes and the
// connectors between them in ranks, a Sugiyama-lite pass. Pure, iterative and deterministic for the same input:
//
// 1. Cycles are broken by reversing the back edges a depth-first walk in input order finds.
// 2. Ranks by longest path from the sources.
// 3. Order inside each rank by the barycentre of the neighbours in the rank before (down sweeps) or after (up sweeps),
//    4 sweeps, ties kept in input order.
// 4. Fixed gaps: 80 between ranks, 48 between boxes in one rank; each rank centred on the widest.
//
// Edges to unknown ids and self loops are ignored. Nodes past `BOARD_ITEMS_MAX` are refused by the caller's caps
// before this runs; the work here is O((nodes + edges) x sweeps) plus a sort per rank.

export type LayeredNode = { id: string; w: number; h: number };
export type LayeredEdge = { from: string; to: string };
export type LayeredDirection = 'down' | 'right';

export type LayeredResult = {
  /** Each node's top-left corner, the layout's own origin at (0, 0). */
  positions: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
  /** Ranks by node id (0 for the sources). */
  ranks: Map<string, number>;
  /** How many edges were reversed to break cycles. */
  reversed: number;
};

export const LAYERED_RANK_GAP = 80;
export const LAYERED_NODE_GAP = 48;
export const LAYERED_SWEEPS = 4;

const finiteSide = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 1);

export const layoutLayered = (nodes: readonly LayeredNode[], edges: readonly LayeredEdge[], dir: LayeredDirection, gaps: { rank?: number; node?: number } = {}): LayeredResult => {
  const rankGap = gaps.rank ?? LAYERED_RANK_GAP;
  const nodeGap = gaps.node ?? LAYERED_NODE_GAP;
  const index = new Map<string, number>();
  const list: LayeredNode[] = [];
  for (const node of nodes) {
    if (index.has(node.id)) continue;
    index.set(node.id, list.length);
    list.push({ id: node.id, w: finiteSide(node.w), h: finiteSide(node.h) });
  }
  const n = list.length;
  // Adjacency in input order, duplicates and self loops dropped.
  const out: number[][] = Array.from({ length: n }, () => []);
  const seen = new Set<string>();
  for (const edge of edges) {
    const from = index.get(edge.from);
    const to = index.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}>${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out[from]?.push(to);
  }

  // 1. Break cycles: an iterative depth-first walk in input order; an edge to a node on the current path is reversed.
  const state = new Uint8Array(n); // 0 new, 1 on the path, 2 done
  const dag: number[][] = Array.from({ length: n }, () => []);
  let reversed = 0;
  for (let start = 0; start < n; start += 1) {
    if (state[start] !== 0) continue;
    const stack: { node: number; next: number }[] = [{ node: start, next: 0 }];
    state[start] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top === undefined) break;
      const targets = out[top.node] ?? [];
      if (top.next >= targets.length) {
        state[top.node] = 2;
        stack.pop();
        continue;
      }
      const target = targets[top.next] as number;
      top.next += 1;
      if (state[target] === 1) {
        reversed += 1;
        dag[target]?.push(top.node);
        continue;
      }
      dag[top.node]?.push(target);
      if (state[target] === 0) {
        state[target] = 1;
        stack.push({ node: target, next: 0 });
      }
    }
  }

  // 2. Longest-path ranks over the acyclic graph (Kahn's order, ties in input order).
  const indegree = new Array<number>(n).fill(0);
  for (const targets of dag) for (const target of targets) indegree[target] = (indegree[target] ?? 0) + 1;
  const rank = new Array<number>(n).fill(0);
  const queue: number[] = [];
  for (let v = 0; v < n; v += 1) if (indegree[v] === 0) queue.push(v);
  for (let head = 0; head < queue.length; head += 1) {
    const v = queue[head] as number;
    for (const target of dag[v] ?? []) {
      rank[target] = Math.max(rank[target] ?? 0, (rank[v] ?? 0) + 1);
      indegree[target] = (indegree[target] ?? 0) - 1;
      if (indegree[target] === 0) queue.push(target);
    }
  }
  const rankCount = n === 0 ? 0 : Math.max(...rank) + 1;
  const layers: number[][] = Array.from({ length: rankCount }, () => []);
  for (let v = 0; v < n; v += 1) layers[rank[v] ?? 0]?.push(v);

  // 3. Barycentre ordering, sweeping down then up.
  const neighboursUp: number[][] = Array.from({ length: n }, () => []);
  const neighboursDown: number[][] = Array.from({ length: n }, () => []);
  for (let v = 0; v < n; v += 1) {
    for (const target of dag[v] ?? []) {
      neighboursDown[v]?.push(target);
      neighboursUp[target]?.push(v);
    }
  }
  const position = new Array<number>(n).fill(0);
  for (const layer of layers) layer.forEach((v, at) => (position[v] = at));
  for (let sweep = 0; sweep < LAYERED_SWEEPS; sweep += 1) {
    const down = sweep % 2 === 0;
    const order = down ? layers.map((_, r) => r).slice(1) : layers.map((_, r) => r).reverse().slice(1);
    for (const r of order) {
      const layer = layers[r];
      if (layer === undefined) continue;
      const keyed = layer.map((v, at) => {
        const neighbours = (down ? neighboursUp[v] : neighboursDown[v]) ?? [];
        const key = neighbours.length === 0 ? at : neighbours.reduce((sum, u) => sum + (position[u] ?? 0), 0) / neighbours.length;
        return { v, key, at };
      });
      keyed.sort((p, q) => p.key - q.key || p.at - q.at);
      layers[r] = keyed.map((entry) => entry.v);
      layers[r]?.forEach((v, at) => (position[v] = at));
    }
  }

  // 4. Coordinates: along the rank axis by the tallest box of each rank, across it with fixed gaps, centred.
  const along = (node: LayeredNode): number => (dir === 'down' ? node.h : node.w);
  const across = (node: LayeredNode): number => (dir === 'down' ? node.w : node.h);
  const rankSize = layers.map((layer) => Math.max(0, ...layer.map((v) => along(list[v] as LayeredNode))));
  const rankSpan = layers.map((layer) => layer.reduce((sum, v) => sum + across(list[v] as LayeredNode), 0) + Math.max(0, layer.length - 1) * nodeGap);
  const widest = Math.max(0, ...rankSpan);
  const positions = new Map<string, { x: number; y: number }>();
  const ranks = new Map<string, number>();
  let offset = 0;
  layers.forEach((layer, r) => {
    let cursor = (widest - (rankSpan[r] ?? 0)) / 2;
    for (const v of layer) {
      const node = list[v] as LayeredNode;
      // Centre each box on its rank's band.
      const inBand = ((rankSize[r] ?? 0) - along(node)) / 2;
      positions.set(node.id, dir === 'down' ? { x: cursor, y: offset + inBand } : { x: offset + inBand, y: cursor });
      ranks.set(node.id, r);
      cursor += across(node) + nodeGap;
    }
    offset += (rankSize[r] ?? 0) + (r < layers.length - 1 ? rankGap : 0);
  });
  return { positions, width: dir === 'down' ? widest : offset, height: dir === 'down' ? offset : widest, ranks, reversed };
};
