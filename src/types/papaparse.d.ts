declare module "papaparse" {
  export interface ParseError {
    type: string;
    code: string;
    message: string;
    row?: number;
  }

  export interface ParseMeta {
    delimiter: string;
    linebreak: string;
    aborted: boolean;
    truncated: boolean;
    cursor: number;
    fields?: string[];
  }

  export interface ParseResult<T = Record<string, string>> {
    data: T[];
    errors: ParseError[];
    meta: ParseMeta;
  }

  export interface ParseConfig {
    delimiter?: string;
    header?: boolean;
    skipEmptyLines?: boolean | "greedy";
    transformHeader?: (header: string, index: number) => string;
    dynamicTyping?: boolean;
  }

  export interface UnparseConfig {
    quotes?: boolean | boolean[];
    delimiter?: string;
    header?: boolean;
    newline?: string;
  }

  const Papa: {
    parse<T = Record<string, unknown>>(
      input: string,
      config?: ParseConfig,
    ): ParseResult<T>;
    unparse(
      data: unknown[] | { fields: string[]; data: unknown[][] },
      config?: UnparseConfig,
    ): string;
  };

  export default Papa;
}
