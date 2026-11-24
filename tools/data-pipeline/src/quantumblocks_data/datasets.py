"""Citations and terms for every source and method that appears in the generated data.

Keep in sync with docs/THIRD_PARTY.md sections 5 and 6.
"""

DATASETS = {
    "nist-asd": {
        "name": "NIST Atomic Spectra Database (SRD 78), version 5.12",
        "citation": "A. Kramida, Yu. Ralchenko, J. Reader and NIST ASD Team, NIST Atomic Spectra Database "
        "(version 5.12), National Institute of Standards and Technology, Gaithersburg, MD (2024).",
        "doi": "10.18434/T4W30F",
        "terms": "All rights reserved by the U.S. Department of Commerce; NIST asks to be acknowledged as the "
        "source. Used with citation in a private repository; re-check before any public release.",
        "used_for": "Ground-state configurations and levels (Z = 1-108), ionization energies of all ion stages.",
    },
    "nubase2020": {
        "name": "NUBASE2020",
        "citation": "F. G. Kondev, M. Wang, W. J. Huang, S. Naimi and G. Audi, The NUBASE2020 evaluation of "
        "nuclear physics properties, Chin. Phys. C 45, 030001 (2021).",
        "doi": "10.1088/1674-1137/abddae",
        "terms": "CC BY 3.0; keep attribution to the authors, title, journal citation and DOI.",
        "used_for": "Nuclides: half-lives, decay modes, spin and parity, isomers, natural abundances, mass excesses.",
    },
    "ame2020": {
        "name": "AME2020",
        "citation": "W. J. Huang, M. Wang, F. G. Kondev, G. Audi and S. Naimi, Chin. Phys. C 45, 030002 (2021); "
        "M. Wang, W. J. Huang, F. G. Kondev, G. Audi and S. Naimi, Chin. Phys. C 45, 030003 (2021).",
        "doi": "10.1088/1674-1137/abddaf",
        "terms": "CC BY 3.0; keep attribution to the authors, title, journal citation and DOI.",
        "used_for": "Atomic masses of nuclear ground states (measured and estimated); binding energy per nucleon B/A as tabulated by AME2020.",
    },
    "ciaaw": {
        "name": "IUPAC/CIAAW standard atomic weights",
        "citation": "T. Prohaska et al., Standard atomic weights of the elements 2021 (IUPAC Technical Report), "
        "Pure Appl. Chem. 94, 573 (2022), with the CIAAW 2024 revisions for Gd, Lu and Zr, as tabulated at "
        "www.ciaaw.org.",
        "doi": "10.1515/pac-2019-0603",
        "terms": "No reuse terms stated on the CIAAW website; values are cited from the published report. "
        "The report citation was checked against Crossref on 2026-11-18 (Pure Appl. Chem. 94, 573-600).",
        "used_for": "Standard and abridged atomic weights; IUPAC element names and symbols.",
    },
    "element-names-ja": {
        "name": "Japanese element names",
        "citation": "Entered by the QuantumBlocks maintainers following the element names used by the Chemical "
        "Society of Japan.",
        "doi": None,
        "terms": "Names are facts; not yet checked against the Chemical Society of Japan list.",
        "used_for": "Japanese element names.",
    },
    "nasa-glenn-thermo": {
        "name": "NASA Glenn thermodynamic database (thermo.inp of NASA CEA v3.3.4)",
        "citation": "B. J. McBride, M. J. Zehe and S. Gordon, NASA Glenn Coefficients for Calculating "
        "Thermodynamic Properties of Individual Species, NASA/TP-2002-211556 (2002). File data/thermo.inp of "
        "github.com/nasa/cea at commit 4c5c612efa2002a94e3a5a1f33b1674d55c65340 (tag v3.3.4).",
        "doi": None,
        "terms": "Apache-2.0 (Copyright 2025, United States Government as represented by the Administrator of "
        "NASA). LICENSE.txt and NOTICE.txt from the same commit are stored next to the file and must accompany "
        "every copy. Records from the TRC (code n) and Barin (code bar) compilations are not used.",
        "used_for": "Enthalpies of formation and H298-H0 of gas-phase atoms, ions and molecules: atomization "
        "energies, average bond energies and electron affinities at 0 K (data/thermochemistry.json).",
    },
    "pyykko-radii": {
        "name": "Pyykko covalent radii (single, double and triple bonds), from the mendeleev package database",
        "citation": "P. Pyykko and M. Atsumi, Chem. Eur. J. 15, 186 (2009), doi:10.1002/chem.200800987 "
        "(single bonds); P. Pyykko and M. Atsumi, Chem. Eur. J. 15, 12770 (2009), doi:10.1002/chem.200901472 "
        "(double bonds); P. Pyykko, S. Riedel and M. Patzschke, Chem. Eur. J. 11, 3511 (2005), "
        "doi:10.1002/chem.200401299 (triple bonds). Values read from mendeleev/elements.db of "
        "github.com/lmmentel/mendeleev at commit bd4716bff94c7acf22210d6ffb75dbd1fcc4f9bc (tag v1.3.0).",
        "doi": "10.1002/chem.200800987",
        "terms": "mendeleev: MIT License (Copyright 2015 Lukasz Mentel; stored next to the database). Only the "
        "columns covalent_radius_pyykko, covalent_radius_pyykko_double and covalent_radius_pyykko_triple are "
        "read; no other column of the database is used.",
        "used_for": "Covalent radii (pm) for single, double and triple bonds.",
    },
}

METHODS = {
    "slater-1930": {
        "name": "Slater's rules for screening constants",
        "citation": "J. C. Slater, Atomic shielding constants, Phys. Rev. 36, 57 (1930).",
        "doi": "10.1103/PhysRev.36.57",
    },
    "madelung-rule": {
        "name": "Madelung (n + l) filling rule",
        "citation": "Rule-based prediction used only where NIST ASD has no ground state (Z = 109-118). "
        "Not a literature value.",
        "doi": None,
    },
    "hund-rule": {
        "name": "Hund's first rule within each subshell",
        "citation": "Assignment of (n, l, ml, ms) to electrons, made by this pipeline from the configuration.",
        "doi": None,
    },
    "representative-nuclide": {
        "name": "Representative nuclide of an element",
        "citation": "Rule of this pipeline for per-element nuclear values in data/elements.json: the most "
        "abundant natural isotope; otherwise the longest-lived nuclide with a measured half-life (NUBASE2020), "
        "or the longest-lived of all if none is measured. Not a literature convention.",
        "doi": None,
    },
    "average-bond-energies": {
        "name": "Average bond energies derived by this pipeline",
        "citation": "Each reference molecule's atomization energy at 0 K (from nasa-glenn-thermo) is shared "
        "among the bonds of its Lewis structure, using bond values derived from simpler molecules first. "
        "A textbook procedure applied by this pipeline; not a literature compilation.",
        "doi": None,
    },
}
