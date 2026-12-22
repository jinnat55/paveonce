"""Pure logic: block identity, permit classification, features, model, metrics."""
import math
import re
from bisect import bisect_left, bisect_right
from collections import defaultdict

UTILITY = re.compile(r"GAS|WATER|SEWER|ELECTRIC|COMMUNICATION|STEAM|CONDUIT|CABLE|VAULT|TELEPHONE|TRENCH", re.I)
NOT_UTILITY = re.compile(r"TREE|SIDEWALK|CURB|PED RAMP|INLET|LAND|PARK|CONTAINER|HARDWARE|MANHOLE|FENCE|PHONE|WATERFRONT", re.I)
HORIZON = 365
GRACE = 7  # permits in the first week can belong to the paving job itself


BOROUGH_CODE = {"M": "Manhattan", "X": "Bronx", "B": "Brooklyn", "Q": "Queens", "S": "Staten Island"}


def norm(name):
    return " ".join((name or "").upper().split())


def block_key(borough, on, cross_a, cross_b):
    """(borough+street, crossA, crossB), crosses order-free. None if not a full block.

    Names, not OFT codes: the permit dataset stops filling `oftcode` after mid-2025.
    """
    on, a, b = norm(on), norm(cross_a), norm(cross_b)
    if not (borough and on and a and b) or a == b:
        return None
    return (f"{norm(borough)}|{on}", *sorted((a, b)))


def is_utility(permit_type):
    t = permit_type or ""
    return bool(UTILITY.search(t)) and not NOT_UTILITY.search(t)


class History:
    """Permits grouped by block, kept sorted by start day for fast window counts."""

    def __init__(self, permits):
        # permits: iterable of (key, day:int, is_utility:bool, is_emergency:bool, company:str)
        self.rows = defaultdict(list)
        for key, day, util, emerg, who in permits:
            self.rows[key].append((day, util, emerg, who))
        self.days = {}
        for key, rows in self.rows.items():
            rows.sort()
            self.days[key] = [r[0] for r in rows]
        self.by_street = defaultdict(set)
        for key in self.rows:
            self.by_street[key[0]].add(key)

    def window(self, key, lo, hi):
        """Rows with lo <= day < hi."""
        d = self.days.get(key)
        if not d:
            return []
        return self.rows[key][bisect_left(d, lo):bisect_left(d, hi)]

    def cuts_after(self, key, paved):
        """Non-emergency utility excavation permits starting (paved+GRACE, paved+HORIZON]."""
        d = self.days.get(key)
        if not d:
            return []
        rows = self.rows[key][bisect_right(d, paved + GRACE):bisect_right(d, paved + HORIZON)]
        return [r for r in rows if r[1] and not r[2]]

    def features(self, key, asof):
        """Only information dated before `asof` (no leakage)."""
        own = self.window(key, asof - 365, asof)
        util = sum(1 for r in own if r[1] and not r[2])
        emerg = sum(1 for r in own if r[2])
        other = sum(1 for r in own if not r[1] and not r[2])
        near = 0
        for k in self.by_street.get(key[0], ()):
            if k != key and set(k[1:]) & set(key[1:]):
                near += sum(1 for r in self.window(k, asof - 365, asof) if r[1])
        return [math.log1p(util), math.log1p(emerg), math.log1p(other), math.log1p(near)]


def _solve(a, b):
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(m[r][c]))
        m[c], m[p] = m[p], m[c]
        for r in range(c + 1, n):
            f = m[r][c] / m[c][c]
            for k in range(c, n + 1):
                m[r][k] -= f * m[c][k]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        x[r] = (m[r][n] - sum(m[r][k] * x[k] for k in range(r + 1, n))) / m[r][r]
    return x


def predict(w, x):
    z = w[0] + sum(wi * xi for wi, xi in zip(w[1:], x))
    return 1 / (1 + math.exp(-max(-30, min(30, z))))


def fit_logistic(X, y, l2=1.0, steps=25):
    """Newton's method, ridge penalty on the non-intercept weights."""
    n = len(X[0]) + 1
    w = [0.0] * n
    for _ in range(steps):
        g = [0.0] * n
        h = [[0.0] * n for _ in range(n)]
        for x, t in zip(X, y):
            p = predict(w, x)
            v = [1.0, *x]
            s = p * (1 - p)
            for i in range(n):
                g[i] += (p - t) * v[i]
                for j in range(n):
                    h[i][j] += s * v[i] * v[j]
        for i in range(1, n):
            g[i] += l2 * w[i]
            h[i][i] += l2
        for i in range(n):
            h[i][i] += 1e-9
        step = _solve(h, g)
        w = [wi - d for wi, d in zip(w, step)]
        if max(map(abs, step)) < 1e-8:
            break
    return w


def auc(scores, y):
    """Probability a re-cut block is ranked above a block that stayed closed (ties = half)."""
    pairs = sorted(zip(scores, y))
    pos = sum(y)
    neg = len(y) - pos
    if not pos or not neg:
        return None
    total, i = 0.0, 0
    while i < len(pairs):
        j = i
        while j < len(pairs) and pairs[j][0] == pairs[i][0]:
            j += 1
        rank = (i + j + 1) / 2
        total += rank * sum(t for _, t in pairs[i:j])
        i = j
    return (total - pos * (pos + 1) / 2) / (pos * neg)


def top_share(scores, y, share=0.1):
    """Hit rate among the highest-scored share, and the fraction of all re-cuts it catches."""
    ranked = [t for _, t in sorted(zip(scores, y), key=lambda p: -p[0])]
    k = max(1, round(len(ranked) * share))
    hits = sum(ranked[:k])
    return hits / k, hits / max(1, sum(y))


def calibrator(scores, y, bins=20):
    """Map raw model scores to the rates actually observed in the training year.

    Equal-sized score bands, pooled until the rate never falls as the score rises.
    Returns points [(mean score, observed rate)].
    """
    pairs = sorted(zip(scores, y))
    size = max(1, len(pairs) // bins)
    blocks = []  # [score_sum, hits, n]
    i = 0
    while i < len(pairs):
        j = min(i + size, len(pairs))
        while j < len(pairs) and pairs[j][0] == pairs[j - 1][0]:
            j += 1  # never split equal scores: they were sorted by outcome
        chunk, i = pairs[i:j], j
        blocks.append([sum(s for s, _ in chunk), sum(t for _, t in chunk), len(chunk)])
        while len(blocks) > 1 and (blocks[-2][1] * blocks[-1][2] >= blocks[-1][1] * blocks[-2][2]
                                   or blocks[-1][2] < size):
            last = blocks.pop()
            blocks[-1] = [a + b for a, b in zip(blocks[-1], last)]
    return [(s / n, h / n) for s, h, n in blocks]


def calibrate(points, score):
    """Linear interpolation between calibration points, flat beyond the ends."""
    xs = [p[0] for p in points]
    i = bisect_left(xs, score)
    if i == 0:
        return points[0][1]
    if i == len(points):
        return points[-1][1]
    (x0, y0), (x1, y1) = points[i - 1], points[i]
    return y0 + (y1 - y0) * (score - x0) / (x1 - x0)
