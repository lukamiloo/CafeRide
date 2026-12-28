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
