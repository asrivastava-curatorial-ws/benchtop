/** The parts of ThreeJSTreeGen (ProcThreeTree, MIT) that Benchtop uses; the package ships no typings. */
declare module 'threejs-tree-gen' {
  import type { Group } from 'three';

  export interface SpeciesRecord {
    readonly id: number;
    readonly name: string;
    readonly botanicalName?: string;
    readonly kind: string;
    readonly height?: number;
    readonly regions?: readonly string[];
    readonly tags?: readonly string[];
  }

  export interface TreeInput {
    readonly species?: string;
    readonly seed?: number;
    readonly height?: number;
    readonly [key: string]: unknown;
  }

  export class ThreeJSTreeGen extends Group {
    constructor(input?: TreeInput);
    readonly recipe: Record<string, unknown>;
    readonly stats: { readonly leaves: number; readonly triangles: number };
    updateWind(seconds: number, amount?: number): void;
    dispose(): void;
  }

  export function createTree(input?: TreeInput): ThreeJSTreeGen;
  export function findSpecies(query?: string | { search?: string; kind?: string; tags?: string | string[]; sort?: string }): SpeciesRecord[];
  export const speciesCatalog: readonly SpeciesRecord[];
}
