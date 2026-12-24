#!/usr/bin/env python3
"""Fail CI when parser coverage drops below the agreed floors.

Usage: python3 parser.tests/check_coverage.py parser.tests/TestResults --min-line 75 --min-branch 70
"""
from __future__ import annotations

import argparse
import glob
import sys
import xml.etree.ElementTree as ET


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("results_dir")
    parser.add_argument("--min-line", type=float, default=75.0)
    parser.add_argument("--min-branch", type=float, default=70.0)
    args = parser.parse_args()

    reports = sorted(glob.glob(f"{args.results_dir}/**/coverage.cobertura.xml", recursive=True))
    if not reports:
        print(f"No coverage.cobertura.xml found under {args.results_dir}", file=sys.stderr)
        return 1

    root = ET.parse(reports[-1]).getroot()
    line_rate = float(root.attrib.get("line-rate", 0)) * 100
    branch_rate = float(root.attrib.get("branch-rate", 0)) * 100
    print(f"Parser coverage: line={line_rate:.2f}% (min {args.min_line:.2f}%), "
          f"branch={branch_rate:.2f}% (min {args.min_branch:.2f}%)")

    if line_rate < args.min_line:
        print(f"Line coverage {line_rate:.2f}% is below threshold {args.min_line:.2f}%", file=sys.stderr)
        return 1
    if branch_rate < args.min_branch:
        print(f"Branch coverage {branch_rate:.2f}% is below threshold {args.min_branch:.2f}%", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
