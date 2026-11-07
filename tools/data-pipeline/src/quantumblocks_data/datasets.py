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
        "used_for": "Atomic masses of nuclear ground states.",
    },
    "ciaaw": {
        "name": "IUPAC/CIAAW standard atomic weights",
        "citation": "T. Prohaska et al., Standard atomic weights of the elements 2021 (IUPAC Technical Report), "
        "Pure Appl. Chem. 94, 573 (2022), with the CIAAW 2024 revisions for Gd, Lu and Zr, as tabulated at "
        "www.ciaaw.org.",
        "doi": "10.1515/pac-2019-0603",
        "terms": "No reuse terms stated on the CIAAW website; values are cited from the published report. "
        "The report citation details are from prior knowledge and must be re-checked.",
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
}
