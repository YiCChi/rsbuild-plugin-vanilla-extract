import type { RegistryEntry } from '../rename';

export declare const registry: RegistryEntry[];
export declare function register(filePath: string, declared: string[], ns: Record<string, unknown>): void;
