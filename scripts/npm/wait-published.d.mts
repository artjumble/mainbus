export declare const TOTAL_WAIT_MS: number
export declare function waitSchedule(): number[]
export declare function waitForPublished<T extends { name: string; version: string }>(
  packages: T[],
  isPublished: (item: T) => Promise<boolean>,
  log?: (line: string) => void
): Promise<void>
