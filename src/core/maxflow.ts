/**
 * Maximum-weight closure by minimum cut (Picard 1976), solved with Dinic's max-flow algorithm.
 * Source -> v with capacity w(v) for w > 0, v -> sink with capacity -w(v) for w < 0, and an infinite arc v -> u for
 * every precedence "v needs u". The optimal closure (the pit) is the set of nodes reachable from the source in the
 * residual graph after max flow. This gives exactly the same pit as Lerchs-Grossmann (both find the max closure).
 */
export class MaxFlow {
  n: number;
  head: Int32Array;
  next: number[] = [];
  to: number[] = [];
  cap: number[] = [];
  constructor(n: number) {
    this.n = n;
    this.head = new Int32Array(n).fill(-1);
  }
  addEdge(u: number, v: number, c: number): void {
    this.to.push(v);
    this.cap.push(c);
    this.next.push(this.head[u]);
    this.head[u] = this.to.length - 1;
    this.to.push(u);
    this.cap.push(0);
    this.next.push(this.head[v]);
    this.head[v] = this.to.length - 1;
  }
  run(s: number, t: number): number {
    const n = this.n;
    const level = new Int32Array(n);
    const it = new Int32Array(n);
    const queue = new Int32Array(n);
    const to = Int32Array.from(this.to);
    const nxt = Int32Array.from(this.next);
    const cap = Float64Array.from(this.cap);
    const head = this.head;
    const EPS = 1e-9;
    let flow = 0;
    const stackV = new Int32Array(n);
    const stackE = new Int32Array(n);
    for (;;) {
      level.fill(-1);
      let qh = 0;
      let qt = 0;
      queue[qt++] = s;
      level[s] = 0;
      while (qh < qt) {
        const u = queue[qh++];
        for (let e = head[u]; e !== -1; e = nxt[e]) {
          const v = to[e];
          if (level[v] < 0 && cap[e] > EPS) {
            level[v] = level[u] + 1;
            queue[qt++] = v;
          }
        }
      }
      if (level[t] < 0) break;
      for (let v = 0; v < n; v++) it[v] = head[v];
      // iterative blocking-flow DFS
      for (;;) {
        let sp = 0;
        stackV[0] = s;
        let found = false;
        while (sp >= 0) {
          const u = stackV[sp];
          if (u === t) {
            found = true;
            break;
          }
          let advanced = false;
          while (it[u] !== -1) {
            const e = it[u];
            const v = to[e];
            if (cap[e] > EPS && level[v] === level[u] + 1) {
              stackE[sp] = e;
              stackV[++sp] = v;
              advanced = true;
              break;
            }
            it[u] = nxt[e];
          }
          if (!advanced) {
            level[u] = -1; // dead end
            sp--;
            if (sp >= 0) it[stackV[sp]] = nxt[it[stackV[sp]]];
          }
        }
        if (!found) break;
        let f = Infinity;
        for (let q = 0; q < sp; q++) f = Math.min(f, cap[stackE[q]]);
        for (let q = 0; q < sp; q++) {
          cap[stackE[q]] -= f;
          cap[stackE[q] ^ 1] += f;
        }
        flow += f;
      }
    }
    this.residual = cap;
    this.toArr = to;
    this.nextArr = nxt;
    return flow;
  }
  private residual: Float64Array | null = null;
  private toArr: Int32Array | null = null;
  private nextArr: Int32Array | null = null;
  /** Nodes reachable from s in the residual graph (= source side of the min cut). */
  sourceSide(s: number): Uint8Array {
    const seen = new Uint8Array(this.n);
    const cap = this.residual!;
    const to = this.toArr!;
    const nxt = this.nextArr!;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const u = stack.pop()!;
      for (let e = this.head[u]; e !== -1; e = nxt[e]) {
        const v = to[e];
        if (!seen[v] && cap[e] > 1e-9) {
          seen[v] = 1;
          stack.push(v);
        }
      }
    }
    return seen;
  }
}

/**
 * Highest-label push-relabel (Goldberg-Tarjan) with global relabelling and the gap heuristic, phase 1 only:
 * after phase 1 the nodes that can still reach the sink in the residual graph form the sink side of a minimum cut,
 * which is all a pit (max closure) needs. Much faster than Dinic on pit graphs (long chains of infinite arcs).
 */
export function minCutSourceSide(
  N: number,
  s: number,
  t: number,
  eu: Int32Array,
  ev: Int32Array,
  ec: Float64Array,
): Uint8Array {
  const m = eu.length;
  // CSR with paired reverse edges
  const deg = new Int32Array(N + 1);
  for (let e = 0; e < m; e++) {
    deg[eu[e] + 1]++;
    deg[ev[e] + 1]++;
  }
  for (let v = 0; v < N; v++) deg[v + 1] += deg[v];
  const start = deg;
  const pos = Int32Array.from(start.subarray(0, N));
  const to = new Int32Array(2 * m);
  const cap = new Float64Array(2 * m);
  const rev = new Int32Array(2 * m);
  for (let e = 0; e < m; e++) {
    const a = pos[eu[e]]++;
    const b = pos[ev[e]]++;
    to[a] = ev[e];
    cap[a] = ec[e];
    rev[a] = b;
    to[b] = eu[e];
    cap[b] = 0;
    rev[b] = a;
  }
  return minCutResidual(N, s, t, start, to, cap, rev);
}

/** Push-relabel phase 1 on a residual graph in CSR form (start, to, cap, rev = index of the paired reverse edge). */
export function minCutResidual(
  N: number,
  s: number,
  t: number,
  start: Int32Array,
  to: Int32Array,
  cap: Float64Array,
  rev: Int32Array,
): Uint8Array {
  const label = new Int32Array(N);
  const excess = new Float64Array(N);
  const cur = new Int32Array(N);
  // active nodes per label (singly linked) and every node with a label < N per label (doubly linked, for the gap rule)
  const bucketHead = new Int32Array(N + 1).fill(-1);
  const nextActive = new Int32Array(N).fill(-1);
  const inBucket = new Uint8Array(N);
  const allHead = new Int32Array(N + 1).fill(-1);
  const allNext = new Int32Array(N).fill(-1);
  const allPrev = new Int32Array(N).fill(-1);
  let maxActive = -1;
  let maxLabel = 0; // highest label with a node in its all-list (may be stale high, lists are checked)
  const queue = new Int32Array(N);
  const EPS = 1e-7;

  const addActive = (v: number) => {
    if (inBucket[v] || v === s || v === t || label[v] >= N) return;
    inBucket[v] = 1;
    const l = label[v];
    nextActive[v] = bucketHead[l];
    bucketHead[l] = v;
    if (l > maxActive) maxActive = l;
  };
  const listAdd = (v: number, l: number) => {
    const h = allHead[l];
    allNext[v] = h;
    allPrev[v] = -1;
    if (h >= 0) allPrev[h] = v;
    allHead[l] = v;
    if (l > maxLabel) maxLabel = l;
  };
  const listRemove = (v: number, l: number) => {
    const p = allPrev[v], n = allNext[v];
    if (p >= 0) allNext[p] = n; else allHead[l] = n;
    if (n >= 0) allPrev[n] = p;
  };

  const globalRelabel = () => {
    label.fill(N);
    label[t] = 0;
    let qh = 0;
    let qt = 0;
    queue[qt++] = t;
    while (qh < qt) {
      const v = queue[qh++];
      for (let e = start[v]; e < start[v + 1]; e++) {
        const u = to[e];
        if (label[u] === N && u !== s && cap[rev[e]] > EPS) {
          label[u] = label[v] + 1;
          queue[qt++] = u;
        }
      }
    }
    allHead.fill(-1);
    maxLabel = 0;
    for (let v = 0; v < N; v++) {
      if (label[v] < N && v !== t) listAdd(v, label[v]);
      cur[v] = start[v];
    }
    bucketHead.fill(-1);
    inBucket.fill(0);
    maxActive = -1;
    for (let v = 0; v < N; v++) if (excess[v] > EPS) addActive(v);
  };

  // saturate source arcs
  for (let e = start[s]; e < start[s + 1]; e++) {
    const f = cap[e];
    if (f <= 0) continue;
    cap[e] = 0;
    cap[rev[e]] += f;
    excess[to[e]] += f;
  }
  globalRelabel();
  let relabels = 0;
  const relabelEvery = N * 4;

  while (maxActive >= 0) {
    const u = bucketHead[maxActive];
    if (u === -1) {
      maxActive--;
      continue;
    }
    bucketHead[maxActive] = nextActive[u];
    inBucket[u] = 0;
    if (label[u] >= N) continue;
    // discharge u
    while (excess[u] > EPS) {
      let e = cur[u];
      const end = start[u + 1];
      let pushed = false;
      for (; e < end; e++) {
        const v = to[e];
        if (cap[e] > EPS && label[u] === label[v] + 1) {
          const d = excess[u] < cap[e] ? excess[u] : cap[e];
          cap[e] -= d;
          cap[rev[e]] += d;
          excess[u] -= d;
          excess[v] += d;
          addActive(v);
          if (excess[u] <= EPS) {
            pushed = true;
            break;
          }
        }
      }
      cur[u] = e < end ? e : end;
      if (pushed) break;
      // relabel
      const old = label[u];
      let minL = N;
      for (let q = start[u]; q < end; q++) if (cap[q] > EPS && label[to[q]] + 1 < minL) minL = label[to[q]] + 1;
      listRemove(u, old);
      cur[u] = start[u];
      relabels++;
      if (allHead[old] === -1 && old < N) {
        // gap: nobody can reach the sink through label `old` any more; lift every node above it out of play
        for (let l = old + 1; l <= maxLabel; l++) {
          for (let v = allHead[l]; v >= 0; v = allNext[v]) label[v] = N;
          allHead[l] = -1;
        }
        maxLabel = old > 0 ? old - 1 : 0;
        label[u] = N;
        break;
      }
      label[u] = minL;
      if (minL >= N) break;
      listAdd(u, minL);
      if (relabels % relabelEvery === 0) {
        globalRelabel();
        break;
      }
    }
    if (excess[u] > EPS && label[u] < N) addActive(u);
  }
  // sink side = nodes that can reach t in the residual graph
  const reachT = new Uint8Array(N);
  let qh = 0;
  let qt = 0;
  queue[qt++] = t;
  reachT[t] = 1;
  while (qh < qt) {
    const v = queue[qh++];
    for (let e = start[v]; e < start[v + 1]; e++) {
      const u = to[e];
      if (!reachT[u] && cap[rev[e]] > EPS) {
        reachT[u] = 1;
        queue[qt++] = u;
      }
    }
  }
  const side = new Uint8Array(N);
  for (let v = 0; v < N; v++) side[v] = reachT[v] ? 0 : 1;
  return side;
}

/**
 * Max-weight closure on a subset of nodes.
 * @param nodes   node ids in the subset
 * @param weight  weight by node id
 * @param arcs    flat [v0, u0, v1, u1, ...]: v needs u (both inside the subset)
 * @returns       membership flags indexed by node id (1 = in the optimal closure)
 */
export function maxClosure(nTotal: number, nodes: Int32Array, weight: Float64Array, arcs: Int32Array): Uint8Array {
  const local = new Int32Array(nTotal).fill(-1);
  nodes.forEach((v, q) => (local[v] = q));
  const N = nodes.length;
  const S = N;
  const T = N + 1;
  let m = 0;
  for (let q = 0; q < N; q++) if (weight[nodes[q]] !== 0) m++;
  for (let a = 0; a + 1 < arcs.length; a += 2) if (local[arcs[a]] >= 0 && local[arcs[a + 1]] >= 0) m++;
  const eu = new Int32Array(m);
  const ev = new Int32Array(m);
  const ec = new Float64Array(m);
  let e = 0;
  for (let q = 0; q < N; q++) {
    const w = weight[nodes[q]];
    if (w > 0) {
      eu[e] = S;
      ev[e] = q;
      ec[e++] = w;
    } else if (w < 0) {
      eu[e] = q;
      ev[e] = T;
      ec[e++] = -w;
    }
  }
  for (let a = 0; a + 1 < arcs.length; a += 2) {
    const v = local[arcs[a]];
    const u = local[arcs[a + 1]];
    if (v >= 0 && u >= 0) {
      eu[e] = v;
      ev[e] = u;
      ec[e++] = Infinity;
    }
  }
  const side = minCutSourceSide(N + 2, S, T, eu, ev, ec);
  const out = new Uint8Array(nTotal);
  for (let q = 0; q < N; q++) if (side[q]) out[nodes[q]] = 1;
  return out;
}

/**
 * Max-weight closure when the precedence arcs are already in CSR form over local node numbers 0..N-1:
 * node v needs adj[start[v]] .. adj[start[v+1]-1]. Builds the residual graph directly (no edge-list copy), which
 * roughly halves the memory of large pits.
 */
export function maxClosureCsr(N: number, weight: Float64Array, start: Int32Array, adj: Int32Array): Uint8Array {
  const S = N;
  const T = N + 1;
  const NN = N + 2;
  const deg = new Int32Array(NN + 1);
  for (let v = 0; v < N; v++) {
    deg[v + 1] += start[v + 1] - start[v];
    for (let q = start[v]; q < start[v + 1]; q++) deg[adj[q] + 1]++;
    if (weight[v] > 0) {
      deg[v + 1]++;
      deg[S + 1]++;
    } else if (weight[v] < 0) {
      deg[v + 1]++;
      deg[T + 1]++;
    }
  }
  for (let v = 0; v < NN; v++) deg[v + 1] += deg[v];
  const M2 = deg[NN];
  const pos = Int32Array.from(deg.subarray(0, NN));
  const to = new Int32Array(M2);
  const cap = new Float64Array(M2);
  const rev = new Int32Array(M2);
  const link = (u: number, v: number, c: number) => {
    const a = pos[u]++;
    const b = pos[v]++;
    to[a] = v;
    cap[a] = c;
    rev[a] = b;
    to[b] = u;
    rev[b] = a;
  };
  for (let v = 0; v < N; v++) {
    if (weight[v] > 0) link(S, v, weight[v]);
    else if (weight[v] < 0) link(v, T, -weight[v]);
    for (let q = start[v]; q < start[v + 1]; q++) link(v, adj[q], Infinity);
  }
  const side = minCutResidual(NN, S, T, deg, to, cap, rev);
  return side.subarray(0, N);
}

/** Same closure with Dinic (kept as a cross-check in tests). */
export function maxClosureDinic(nTotal: number, nodes: Int32Array, weight: Float64Array, arcs: Int32Array): Uint8Array {
  const local = new Int32Array(nTotal).fill(-1);
  nodes.forEach((v, q) => (local[v] = q));
  const N = nodes.length;
  const S = N;
  const T = N + 1;
  const mf = new MaxFlow(N + 2);
  for (let q = 0; q < N; q++) {
    const w = weight[nodes[q]];
    if (w > 0) mf.addEdge(S, q, w);
    else if (w < 0) mf.addEdge(q, T, -w);
  }
  for (let a = 0; a + 1 < arcs.length; a += 2) {
    const v = local[arcs[a]];
    const u = local[arcs[a + 1]];
    if (v >= 0 && u >= 0) mf.addEdge(v, u, Infinity);
  }
  mf.run(S, T);
  const side = mf.sourceSide(S);
  const out = new Uint8Array(nTotal);
  for (let q = 0; q < N; q++) if (side[q]) out[nodes[q]] = 1;
  return out;
}
