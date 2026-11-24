// TypeScript view of schemas/element.schema.json, schemas/element-index.schema.json and
// schemas/thermochemistry.schema.json.
// Generated data lives in data/; data/manifest.json explains sources, status values and conventions.

export type SourceId =
  | "nist-asd"
  | "nubase2020"
  | "ame2020"
  | "ciaaw"
  | "element-names-ja"
  | "nasa-glenn-thermo"
  | "pyykko-radii"
  | "slater-1930"
  | "madelung-rule"
  | "hund-rule"
  | "average-bond-energies";

export type Block = "s" | "p" | "d" | "f";

export type Category =
  | "hydrogen"
  | "alkali-metal"
  | "alkaline-earth-metal"
  | "transition-metal"
  | "lanthanoid"
  | "actinoid"
  | "p-block-element"
  | "halogen"
  | "noble-gas";

export type ConfigurationStatus = "evaluated" | "theoretical" | "predicted";

export interface LocalizedName {
  readonly en: string;
  readonly ja: string;
}

export interface Position {
  readonly period: number;
  /** 1-18; absent for the lanthanoid / actinoid rows. */
  readonly group?: number;
  readonly block: Block;
  readonly f_row_index?: number;
}

export interface AbridgedWeight {
  readonly value: number;
  readonly uncertainty?: number;
  readonly text: string;
}

export interface StandardAtomicWeight {
  readonly kind: "value" | "interval" | "none";
  readonly value?: number;
  readonly uncertainty?: number;
  readonly lower?: number;
  readonly upper?: number;
  readonly text: string;
  readonly notes?: readonly ("g" | "m" | "r")[];
  readonly abridged?: AbridgedWeight;
  readonly source: SourceId;
}

export interface SubshellOccupancy {
  readonly n: number;
  readonly l: number;
  readonly label: string;
  readonly occupancy: number;
}

export interface Term {
  readonly symbol?: string;
  readonly raw: string;
  readonly coupling: "LS" | "jj" | "J-only";
  readonly multiplicity?: number;
  readonly L?: number;
  readonly S?: number;
  readonly J?: string;
  readonly parity?: "even" | "odd";
}

export interface Electron {
  readonly n: number;
  readonly l: number;
  readonly ml: number;
  readonly ms: 0.5 | -0.5;
}

export interface GroundState {
  readonly configuration: string;
  readonly subshells: readonly SubshellOccupancy[];
  readonly status: ConfigurationStatus;
  readonly source: SourceId;
  readonly source_text?: {
    readonly ground_shells?: string;
    readonly ground_configuration?: string;
    readonly ground_level?: string;
  };
  readonly term?: Term;
  readonly unpaired_electrons: number;
  readonly total_spin_S: number;
  readonly multiplicity: number;
  readonly spin_source: "term" | "hund-rule";
  readonly electron_assignment: "hund" | "hund-adjusted-to-term";
  readonly electrons: readonly Electron[];
}

export interface Zeff {
  readonly value: number;
  readonly method: SourceId;
}

export interface Orbital {
  readonly label: string;
  readonly subshell: string;
  readonly n: number;
  readonly l: number;
  readonly ml: number;
  readonly occupancy: 1 | 2;
  readonly spins: readonly (0.5 | -0.5)[];
  readonly zeff: Zeff;
  readonly formula_ref: string;
  readonly tiers_available: readonly ("A" | "B" | "B'" | "C")[];
}

export interface IonizationEnergy {
  readonly stage: number;
  readonly ion_charge: number;
  readonly value: number;
  readonly uncertainty?: number;
  readonly status: "measured" | "semi-empirical" | "theoretical";
  readonly nist_references?: string;
}

/** Derived by the pipeline from NASA Glenn data (data/thermochemistry.json); negative = unbound anion. */
export interface ElectronAffinity {
  readonly value: number;
  readonly status: "derived";
  readonly method: SourceId;
}

/** Pyykkö covalent radii in pm; double and triple are absent where the source gives none. */
export interface CovalentRadii {
  readonly single: number;
  readonly double?: number;
  readonly triple?: number;
  readonly source: SourceId;
}

export interface MeasuredValue {
  readonly value: number;
  readonly uncertainty?: number;
  readonly status: "measured" | "systematics";
}

export interface HalfLife {
  readonly kind: "stable" | "radioactive" | "particle-unstable" | "unknown";
  readonly value?: number;
  readonly unit?: string;
  readonly relation?: "<" | ">" | "~";
  readonly uncertainty?: number;
  readonly uncertainty_text?: string;
  readonly status?: "measured" | "systematics";
  readonly seconds?: number;
}

export interface DecayMode {
  readonly mode?: string;
  readonly relation?: "=" | "~" | "<" | ">";
  readonly intensity_percent?: number;
  readonly uncertainty_percent?: number;
  readonly questionable?: true;
  readonly systematics?: true;
  readonly note?: string;
  readonly raw: string;
}

export interface Abundance {
  readonly value: number;
  readonly uncertainty?: number;
}

export interface ExcitedState {
  readonly label: string;
  readonly kind: "isomer" | "level" | "resonance" | "isobaric-analog-state";
  readonly excitation_energy_keV?: MeasuredValue;
  readonly half_life: HalfLife;
  readonly spin_parity?: string;
  readonly decay_modes?: readonly DecayMode[];
  readonly natural_abundance_percent?: Abundance;
  readonly ordering_uncertain?: true;
  readonly discovery_year?: number;
}

export interface Nuclide {
  readonly A: number;
  readonly N: number;
  readonly mass_excess_keV?: MeasuredValue;
  readonly atomic_mass_u?: MeasuredValue;
  /** AME2020 binding energy per nucleon B/A from atomic masses (electron binding not removed). */
  readonly binding_energy_per_nucleon_keV?: MeasuredValue;
  readonly half_life: HalfLife;
  readonly spin_parity?: string;
  readonly decay_modes?: readonly DecayMode[];
  readonly natural_abundance_percent?: Abundance;
  readonly discovery_year?: number;
  readonly excited_states?: readonly ExcitedState[];
}

export interface GlyphData {
  readonly valence_electrons: number;
  readonly valence_capacity: 2 | 8 | 18 | 32;
  readonly valence_subshells: readonly string[];
  readonly inner_shells: readonly { readonly n: number; readonly electrons: number }[];
  readonly outer_shell_n: number;
  readonly outer_shell_electrons: number;
  readonly formula_ref: string;
  readonly convention: string;
}

export interface ElementRecord {
  readonly schema: "quantumblocks/element/1";
  readonly Z: number;
  readonly symbol: string;
  readonly name: LocalizedName;
  readonly name_sources: { readonly en: SourceId; readonly ja: SourceId };
  readonly position: Position;
  readonly category: Category;
  readonly standard_atomic_weight: StandardAtomicWeight;
  readonly ground_state: GroundState;
  readonly orbitals: readonly Orbital[];
  readonly effective_nuclear_charge: readonly {
    readonly subshell: string;
    readonly n: number;
    readonly l: number;
    readonly value: number;
    readonly method: SourceId;
  }[];
  readonly energies: {
    readonly ionization_eV: readonly IonizationEnergy[];
    readonly ionization_source?: SourceId;
    readonly electron_affinity_eV?: ElectronAffinity;
  };
  readonly covalent_radius_pm: CovalentRadii;
  readonly isotopes: {
    readonly source: SourceId;
    readonly mass_source: SourceId;
    readonly has_stable_isotope: boolean;
    readonly nuclides: readonly Nuclide[];
  };
  readonly glyph: GlyphData;
  readonly provenance: { readonly generated_by: string; readonly sources: readonly SourceId[] };
}

export interface RepresentativeNuclide {
  readonly A: number;
  readonly nuclide: string;
  /** Most abundant natural isotope, or the longest-lived nuclide for elements without one. */
  readonly basis: "most-abundant" | "longest-lived";
  readonly binding_energy_per_nucleon_keV: MeasuredValue;
  readonly source: "ame2020";
}

export interface ElementIndexEntry {
  readonly Z: number;
  readonly symbol: string;
  readonly name: LocalizedName;
  readonly position: Position;
  readonly category: Category;
  readonly configuration: string;
  readonly configuration_status: ConfigurationStatus;
  readonly abridged_atomic_weight?: AbridgedWeight;
  readonly has_stable_isotope: boolean;
  /** Nuclide that stands for the element in per-element nuclear values (method representative-nuclide). */
  readonly representative_nuclide?: RepresentativeNuclide;
  readonly valence_electrons: number;
  readonly valence_capacity: 2 | 8 | 18 | 32;
  readonly file: string;
}

export interface ElementIndex {
  readonly schema: "quantumblocks/element-index/1";
  readonly elements: readonly ElementIndexEntry[];
}

// data/thermochemistry.json (schemas/thermochemistry.schema.json). Energies at 0 K; see `convention`.

export type ThermoBondOrder = 1 | 2 | 3;

export interface ThermoSpecies {
  readonly nasa_name: string;
  /** Absent for the electron. */
  readonly symbol?: string;
  readonly Z?: number;
  readonly charge: number;
  readonly dfH298_kJ: number;
  readonly h298_minus_h0_kJ: number;
  readonly nasa_reference_code: string;
  readonly nasa_comment?: string;
}

export interface LewisBond {
  readonly a: string;
  readonly b: string;
  readonly order: ThermoBondOrder;
  readonly count: number;
}

export interface ReferenceMolecule {
  readonly id: string;
  readonly nasa_name: string;
  /** Hill order. */
  readonly formula: string;
  readonly elements: Readonly<Record<string, number>>;
  readonly dfH298_kJ: number;
  readonly h298_minus_h0_kJ: number;
  readonly atomization_energy_0K_kJ: number;
  readonly nasa_reference_code: string;
  readonly nasa_comment?: string;
  readonly bonds: readonly LewisBond[];
}

export interface AverageBondEnergy {
  /** Element symbols, a <= b alphabetically. */
  readonly a: string;
  readonly b: string;
  readonly order: ThermoBondOrder;
  /** Average bond dissociation energy at 0 K, kJ/mol. */
  readonly value_kJ: number;
  /** `id` of the reference molecule. */
  readonly derived_from: string;
  readonly derivation: string;
  readonly note?: string;
  readonly status: "derived";
}

export interface DerivedElectronAffinity {
  readonly symbol: string;
  readonly Z: number;
  readonly value_eV: number;
  readonly atom_nasa_name: string;
  readonly anion_nasa_name: string;
  readonly status: "derived";
}

export interface SkippedDerivation {
  readonly molecule?: string;
  readonly nasa_name?: string;
  readonly bond?: string;
  readonly anion?: string;
  readonly reason: string;
}

export interface ThermochemistryData {
  readonly schema: "quantumblocks/thermochemistry/1";
  readonly convention: string;
  readonly ev_in_kJ_per_mol: number;
  readonly species: readonly ThermoSpecies[];
  readonly molecules: readonly ReferenceMolecule[];
  readonly bond_energies: readonly AverageBondEnergy[];
  readonly electron_affinities: readonly DerivedElectronAffinity[];
  readonly skipped: readonly SkippedDerivation[];
  readonly provenance: {
    readonly generated_by: string;
    readonly sources: readonly ("nasa-glenn-thermo" | "average-bond-energies")[];
  };
}
