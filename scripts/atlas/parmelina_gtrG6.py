"""GTR+Gamma(6) pairwise maximum-likelihood distances for the Parmelina ITS haplotypes.

A Python port of the authors' 05b_mldist.R (Del-Prado et al. 2026, Zenodo 22933871), "pairwise" mode:
for each pair of haplotypes, sites where either sequence has a gap or an unknown character are dropped;
IUPAC ambiguity codes are summed over their compatible bases; the distance is the branch length that
maximises the pair's likelihood under GTR with six discrete gamma categories (mean-normalised), with
the rate matrix, base frequencies and alpha fixed at the values fitted to the haplotype tree.

The fitted parameters (gtrG6_params.json) come from the authors' own phangorn code (optim.pml, GTR, k = 6,
optGamma, optEdge) run in R 4.3 with phangorn 2.12.1. The R version of this step takes hours; this one
takes about 20 s.

Usage (from the repository root):
  python3 -I scripts/atlas/parmelina_gtrG6.py tests/fixtures/atlas/empirical/parmelina out.csv
Writes hap1, hap2, d_gtrG6_pairwise, g1, g2, s1, s2, d_tn93_deposited in the order of R's combn(94, 2).
Needs numpy and scipy.
"""
import csv, json, sys
from pathlib import Path

import numpy as np
from scipy.optimize import minimize_scalar
from scipy.stats import gamma

AMB = {'A': [0], 'C': [1], 'G': [2], 'T': [3], 'R': [0, 2], 'Y': [1, 3], 'S': [1, 2], 'W': [0, 3], 'K': [2, 3],
       'M': [0, 1], 'B': [1, 2, 3], 'D': [0, 2, 3], 'H': [0, 1, 3], 'V': [0, 1, 2], 'N': [0, 1, 2, 3]}
MASK = {c: np.isin(np.arange(4), v).astype(float) for c, v in AMB.items()}


def model(params):
    alpha, bf, rr = params['alpha'][0], np.array(params['bf']), np.array(params['rr'])
    R = np.zeros((4, 4))
    # phangorn/R order of lower.tri (column-major): AC, AG, AT, CG, CT, GT
    R[[1, 2, 3, 2, 3, 3], [0, 0, 0, 1, 1, 2]] = rr
    R = R + R.T
    Q = R * bf[None, :]
    np.fill_diagonal(Q, 0)
    np.fill_diagonal(Q, -Q.sum(1))
    Q /= -(np.diag(Q) * bf).sum()                      # mean rate 1
    lam, V = np.linalg.eig(Q)
    Vi = np.linalg.inv(V)
    k = 6
    rates = gamma.ppf((np.arange(k) + 0.5) / k, a=alpha, scale=1 / alpha)
    rates /= rates.mean()
    return bf, rates, (lambda t: np.real((V * np.exp(lam * t)) @ Vi))


def ml_distance(x, y, bf, rates, Pt):
    keep = [i for i in range(len(x)) if x[i] in AMB and y[i] in AMB]
    X = np.array([MASK[x[i]] for i in keep]) * bf
    Y = np.array([MASK[y[i]] for i in keep])

    def nll(t):
        p = sum(np.einsum('si,ij,sj->s', X, Pt(t * r), Y) for r in rates) / len(rates)
        return -np.log(p).sum()
    return minimize_scalar(nll, bounds=(1e-6, 1.5), method='bounded', options={'xatol': 1e-7}).x


def main(fixture_dir, out):
    d = Path(fixture_dir)
    bf, rates, Pt = model(json.loads((d / 'gtrG6_params.json').read_text()))
    seqs, name = {}, None
    for line in (d / 'ParmelinaDataMatrixHaplotype2025BP.fas').read_text().splitlines():
        line = line.strip()
        if line.startswith('>'):
            name = line[1:].strip(); seqs[name] = ''
        elif name:
            seqs[name] += line.upper()
    hap = list(csv.DictReader(open(d / 'haplotype_assignment.csv')))
    tn93 = [float(r['d']) for r in csv.DictReader(open(d / 'pairwise_tn93_deposited.csv'))]
    merge = {'F1*': 'F1', 'F5*': 'F5'}
    rows, k = [], 0
    for i in range(len(hap)):
        for j in range(i + 1, len(hap)):
            a, b = hap[i], hap[j]
            rows.append([a['haplotype'], b['haplotype'], ml_distance(seqs[a['haplotype']], seqs[b['haplotype']], bf, rates, Pt),
                         merge.get(a['subclade'], a['subclade']), merge.get(b['subclade'], b['subclade']),
                         a['species'], b['species'], tn93[k]])
            k += 1
    with open(out, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['hap1', 'hap2', 'd_gtrG6_pairwise', 'g1', 'g2', 's1', 's2', 'd_tn93_deposited'])
        w.writerows(rows)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
