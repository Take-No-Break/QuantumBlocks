/**
 * Eyring rate, half-life and the order-of-magnitude lifetime class (SPEC §4.6 item 5, ADR 0010).
 *
 * k = κ (k_B T / h) exp(−ΔG‡ / RT), t½ = ln 2 / k. The class is the decade of t½ and a plain band.
 * The Python twin is services/compute/src/quantumblocks_compute/lifetime.py; both are checked
 * against the formulas.json test vectors.
 *
 * Constants: exact SI values of the 2019 SI (CODATA 2018). H. Eyring, J. Chem. Phys. 3, 107 (1935).
 */

export const BOLTZMANN_J_PER_K = 1.380649e-23;
export const PLANCK_J_S = 6.62607015e-34;
export const AVOGADRO_PER_MOL = 6.02214076e23;
/** R = k_B · N_A (J mol⁻¹ K⁻¹), written out so both implementations use the same double. */
export const GAS_CONSTANT_J_PER_MOL_K = 8.31446261815324;
export const LN2 = 0.6931471805599453;
export const STANDARD_TEMPERATURE_K = 298.15;
/** The barrier error the warning is about (SPEC §4.6): ±10 kJ/mol. */
export const BARRIER_UNCERTAINTY_KJ_PER_MOL = 10;
export const SECONDS_PER_HOUR = 3600;
/** Julian year (365.25 days), as used for half-lives. */
export const SECONDS_PER_YEAR = 31557600;

/** Eyring rate constant in s⁻¹ for a free-energy barrier in kJ/mol (transmission coefficient κ). */
export function eyringRate(barrierKjPerMol: number, temperatureK: number = STANDARD_TEMPERATURE_K, kappa = 1): number {
  return ((kappa * BOLTZMANN_J_PER_K * temperatureK) / PLANCK_J_S) * Math.exp(-(1000 * barrierKjPerMol) / (GAS_CONSTANT_J_PER_MOL_K * temperatureK));
}

export function halfLife(rate: number): number {
  return LN2 / rate;
}

/** Factor by which ±δ kJ/mol changes the rate (about 56.5 for 10 kJ/mol at 298.15 K). */
export function uncertaintyFactor(deltaKjPerMol: number = BARRIER_UNCERTAINTY_KJ_PER_MOL, temperatureK: number = STANDARD_TEMPERATURE_K): number {
  return Math.exp((1000 * deltaKjPerMol) / (GAS_CONSTANT_J_PER_MOL_K * temperatureK));
}

export type LifetimeBand = "sub-millisecond" | "milliseconds-to-seconds" | "seconds-to-hours" | "hours-to-years" | "years-or-longer";

/** Upper limits (s, exclusive) of the bands, in order. */
export const LIFETIME_BANDS: readonly { readonly band: LifetimeBand; readonly below: number }[] = [
  { band: "sub-millisecond", below: 1e-3 },
  { band: "milliseconds-to-seconds", below: 1 },
  { band: "seconds-to-hours", below: SECONDS_PER_HOUR },
  { band: "hours-to-years", below: SECONDS_PER_YEAR },
  { band: "years-or-longer", below: Infinity },
];

export interface LifetimeClass {
  /** floor(log10 t½): t½ lies in [10^decade, 10^(decade+1)) s. */
  readonly decade: number;
  readonly band: LifetimeBand;
}

export function lifetimeClass(halfLifeS: number): LifetimeClass {
  if (!(halfLifeS > 0) || !Number.isFinite(halfLifeS)) throw new RangeError(`half-life must be a positive finite number, got ${halfLifeS}`);
  let decade = Math.floor(Math.log10(halfLifeS));
  // log10 can round across an exact power of ten; keep 10^decade ≤ t½ < 10^(decade+1).
  if (10 ** decade > halfLifeS) decade -= 1;
  else if (10 ** (decade + 1) <= halfLifeS) decade += 1;
  const band = LIFETIME_BANDS.find((b) => halfLifeS < b.below)!.band;
  return { decade, band };
}
