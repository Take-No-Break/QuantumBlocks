"""Endpoint comparison of the barrier job (GPT review round 1 suggestion)."""

from __future__ import annotations

import numpy as np

from quantumblocks_compute.saddle_job import aligned_rmsd, distance_rms

PYRAMID = np.array([[0.0, 0.0, 0.12], [0.94, 0.0, -0.27], [-0.47, 0.814, -0.27], [-0.47, -0.814, -0.27]])


def rotation(angle):
    c, s = np.cos(angle), np.sin(angle)
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


def test_rotated_copy_is_the_same_basin():
    moved = PYRAMID @ rotation(0.7).T + np.array([1.0, -2.0, 0.5])
    assert distance_rms(PYRAMID, moved) < 1e-12
    assert aligned_rmsd(PYRAMID, moved) < 1e-9


def test_inverted_nh3_is_a_mirror_image_not_the_same_basin():
    inverted = PYRAMID * np.array([1.0, 1.0, -1.0])  # umbrella flipped through the plane
    assert distance_rms(PYRAMID, inverted) < 1e-12  # same distances
    assert aligned_rmsd(PYRAMID, inverted) > 0.1  # but not superimposable with labelled atoms
