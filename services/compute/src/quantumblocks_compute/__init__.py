"""QuantumBlocks compute service (docs/SPEC.md §5, Tier B / B' / C).

Keep this module free of heavy imports: spawned job workers import the package before
they set OMP_NUM_THREADS, and PySCF must not be loaded by then (ADR 0007).
"""

__version__ = "0.1.0"
