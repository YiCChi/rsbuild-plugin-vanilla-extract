export interface IdentifierFunctionArgs {
  hash: string;
  debugId?: string;
  filePath: string;
  packageName?: string;
}

/** Same values as vanilla-extract's `identifiers` option. */
export type IdentifierOption = 'short' | 'debug' | ((args: IdentifierFunctionArgs) => string);
