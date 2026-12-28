export interface ResolveMachODependencyOptions {
  referencingFile: string;
  executablePath: string;
  rpaths?: string[];
  searchDirs?: string[];
  exists: (candidate: string) => boolean;
}

export function parseOtoolLDependencies(output: string): string[];
export function parseOtoolRpaths(output: string): string[];
export function parseOtoolId(output: string): string | null;
export function isAppleSystemDylib(installName: string): boolean;
export function isSimplebleLibraryName(name: string): boolean;
export function resolveMachODependency(
  installName: string,
  options: ResolveMachODependencyOptions,
): string | null;

export function parsePeImportDllNames(input: Uint8Array | ArrayBuffer): string[];
export function parseDumpbinDependents(output: string): string[];
export function parseObjdumpPeImports(output: string): string[];
export function isWindowsSystemDll(name: string): boolean;
export function isWindowsMsvcRuntimeDll(name: string): boolean;
export function resolveWindowsDllDependency(
  dllName: string,
  options: {
    referencingFile?: string;
    searchDirs?: string[];
    exists: (candidate: string) => boolean;
  },
): string | null;
export function buildWindowsDllSearchDirs(options?: {
  simpleblePrefix?: string;
  opensslRoot?: string;
  vcRedistDirs?: string[];
  pathEnv?: string;
  extraDirs?: string[];
}): string[];
