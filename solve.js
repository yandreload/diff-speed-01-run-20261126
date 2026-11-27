// diff-speed: a fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns make.fun's own patch of { old, new } as one JSON string,
// exactly as makefun-diff 1.0.0 returns it: lines cut after every "\n" (a "\r"
// is part of its line, a last line with no "\n" is a line too); the common
// prefix of lines kept, then the common suffix of what is left; between them
// Myers's greedy search from the first lines, keeping on each diagonal the
// path reaching furthest into the old text and, when a deletion and an
// insertion reach the same point, the deletion's; never moving past either
// text's end, pruning no edge diagonal, and following every run of lines
// equal in both as far as it goes; the first path to reach both ends is the
// script. The patch is "makefun-diff/1 old=N new=M hunks=H deleted=D
// inserted=I", then per hunk "@ os ol ns nl" and one line per line it covers
// ("= " kept, "- " deleted, "+ " inserted), deletions before insertions in
// each change run, up to 3 kept lines before and after each run, two runs at
// most 6 kept lines apart sharing a hunk, and a line that ends its text with
// no newline written with one and followed by a line "%". Identical texts
// are the first line alone.
//
// Speed comes from doing the same search without the reference's
// per-cell object allocations: lines are interned to small integer ids once
// (a Map from the line string to its id, shared by both texts), the search
// keeps its furthest points in one Int32Array per depth (oldPos + 2, so 0
// means "no path reached this diagonal"), and the script is rebuilt by
// walking those arrays backwards instead of threading path objects through
// the search. The tie-break is reproduced exactly: on a tie the deletion's
// oldPos equals the insertion's, so the forward pass can take the larger of
// the two candidates, and the backward pass re-derives which edit it was
// from the same stored values.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** A text cut after every "\n": the raw lines, and whether the last kept
 *  line ends its text with no newline (only that line can lack one). */
function tokenize(text) {
  const parts = text.split('\n');
  if (parts[parts.length - 1] === '') {
    parts.length -= 1;
    return { parts, bare: false };
  }
  return { parts, bare: true };
}

/** Whether line i of a tokenized text ends with a newline. */
function hasNewline(tok, i) {
  return i < tok.parts.length - 1 || !tok.bare;
}

/**
 * Myers's greedy search over the id arrays ia (n lines) into ib (m lines).
 * Returns the stored furthest points per depth, the depth D of the first
 * path to reach both ends, and that path's diagonal. Vs[d] is an Int32Array
 * of the furthest oldPos + 2 for diagonals -d..d (index k + d); 0 means no
 * path reached that diagonal at that depth.
 */
function myersForward(ia, ib, n, m) {
  const A = ia;
  const B = ib;
  // Depth 0: the snake from (-1, -1), the lines equal in both from the start.
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) {
    x++;
    y++;
  }
  const Vs = [];
  const V0 = new Int32Array(1);
  V0[0] = x + 2;
  Vs.push(V0);
  if (x + 1 >= n && y + 1 >= m) return { Vs, D: 0, kEnd: 0 };
  for (let d = 1; d <= n + m; d++) {
    const Vp = Vs[d - 1];
    const Vn = new Int32Array(2 * d + 1);
    const vlen = Vp.length;
    // Vp[j - 2] of this cell is Vp[j] of the previous one (j steps by 2),
    // so one read per cell serves both candidates.
    let prevA = 0;
    for (let j = 0; j <= 2 * d; j += 2) {
      const k = j - d;
      const sA = j <= vlen - 1 ? Vp[j] : 0;
      const sR = prevA;
      prevA = sA;
      // A deletion from diagonal k - 1 reaches oldPos sR - 1, an insertion
      // from diagonal k + 1 reaches oldPos sA - 2; either is a candidate
      // only when it stays inside its text.
      const canRemove = sR !== 0 && sR - 1 < n;
      const canAdd = sA !== 0 && sA - 2 - k < m;
      if (!canRemove && !canAdd) continue;
      // The deletion when both reach one point: on a tie sR - 1 equals
      // sA - 2, so the larger candidate is the deletion's either way.
      let ox;
      if (canRemove && canAdd) ox = sR - 1 >= sA - 2 ? sR - 1 : sA - 2;
      else if (canRemove) ox = sR - 1;
      else ox = sA - 2;
      let oy = ox - k;
      while (ox + 1 < n && oy + 1 < m && A[ox + 1] === B[oy + 1]) {
        ox++;
        oy++;
      }
      Vn[j] = ox + 2;
      if (ox + 1 >= n && oy + 1 >= m) {
        Vs.push(Vn);
        return { Vs, D: d, kEnd: k };
      }
    }
    Vs.push(Vn);
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * The edit runs of the search, rebuilt by walking the stored furthest
 * points backwards from (D, kEnd). At each depth the edit is re-derived
 * from the same two candidates the forward pass compared, so the runs are
 * the script the forward pass built. Returns [{ kind, count }] in order.
 */
function myersBacktrack(Vs, D, kEnd, n, m) {
  if (D === 0) {
    const kept = Vs[0][0] - 2 + 1;
    return kept > 0 ? [{ kind: KEEP, count: kept }] : [];
  }
  const segs = [];
  let k = kEnd;
  let ox = Vs[D][kEnd + D] - 2;
  for (let d = D; d >= 1; d--) {
    const Vp = Vs[d - 1];
    const vlen = Vp.length;
    const j = k + d;
    const sR = j >= 2 ? Vp[j - 2] : 0;
    const sA = j <= vlen - 1 ? Vp[j] : 0;
    const canRemove = sR !== 0 && sR - 1 < n;
    const canAdd = sA !== 0 && sA - 2 - k < m;
    let del;
    let snake;
    let srcX;
    if (canRemove && (!canAdd || sR - 1 >= sA - 2)) {
      del = true;
      srcX = sR - 2;
      snake = ox - (sR - 1);
    } else {
      del = false;
      srcX = sA - 2;
      snake = ox - (sA - 2);
    }
    if (snake > 0) segs.push({ kind: KEEP, count: snake });
    segs.push({ kind: del ? DELETE : INSERT, count: 1 });
    ox = srcX;
    k = del ? k - 1 : k + 1;
  }
  if (ox + 1 > 0) segs.push({ kind: KEEP, count: ox + 1 });
  segs.reverse();
  const runs = [];
  for (const s of segs) {
    if (s.kind === KEEP && s.count === 0) continue;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === s.kind) last.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** The edit runs of ia (n lines) into ib (m lines), in order. */
function editRuns(ia, ib, n, m) {
  if (n === 0) return m > 0 ? [{ kind: INSERT, count: m }] : [];
  if (m === 0) return [{ kind: DELETE, count: n }];
  const { Vs, D, kEnd } = myersForward(ia, ib, n, m);
  return myersBacktrack(Vs, D, kEnd, n, m);
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a
 *  line of its own when the line had no newline. */
function written(op, part, nl) {
  return nl ? op + part + '\n' : op + part + '\n%\n';
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Identical texts are the header alone; the line count is the newlines
  // plus one when the text is non-empty and ends without one.
  if (input.old === input.new) {
    const parts = input.old.split('\n');
    let count = parts.length - 1;
    if (parts[parts.length - 1] !== '') count += 1;
    return `makefun-diff/1 old=${count} new=${count} hunks=0 deleted=0 inserted=0\n`;
  }
  const oldTok = tokenize(input.old);
  const newTok = tokenize(input.new);
  const a = oldTok.parts;
  const b = newTok.parts;
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix] && hasNewline(oldTok, prefix) === hasNewline(newTok, prefix)) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix && suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix] &&
    hasNewline(oldTok, n - 1 - suffix) === hasNewline(newTok, m - 1 - suffix)
  ) suffix++;
  const nMid = n - prefix - suffix;
  const mMid = m - prefix - suffix;
  let midRuns;
  if (nMid === 0 && mMid === 0) {
    midRuns = [];
  } else {
    // Intern the middle slices' lines to ids, one Map for both texts, so
    // the search compares integers. A bare last line (no trailing newline)
    // gets a negated id, so it can never equal a terminated line, while two
    // bare lines still compare equal when their text does.
    const ids = new Map();
    const ia = new Int32Array(nMid);
    const ib = new Int32Array(mMid);
    let next = 0;
    for (let i = 0; i < nMid; i++) {
      const s = a[prefix + i];
      let id = ids.get(s);
      if (id === undefined) {
        id = next++;
        ids.set(s, id);
      }
      ia[i] = id;
    }
    for (let i = 0; i < mMid; i++) {
      const s = b[prefix + i];
      let id = ids.get(s);
      if (id === undefined) {
        id = next++;
        ids.set(s, id);
      }
      ib[i] = id;
    }
    if (suffix === 0) {
      if (oldTok.bare) ia[nMid - 1] = -(ia[nMid - 1] + 1);
      if (newTok.bare) ib[mMid - 1] = -(ib[mMid - 1] + 1);
    }
    midRuns = editRuns(ia, ib, nMid, mMid);
  }
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of midRuns) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at], hasNewline(oldTok, at)));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i], hasNewline(oldTok, c.o + i)));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i], hasNewline(newTok, c.p + i)));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at], hasNewline(oldTok, at)));
  }
  return out.join('');
}
