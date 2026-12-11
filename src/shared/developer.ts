/** The environment variable that turns Developer features on for a dev or test run. */
export const DEVELOPER_ENV = 'MAINBUS_DEVELOPER'

/** Developer features (base branch tests and build instructions) are off unless someone turns them on. */
export const DEVELOPER_FEATURES_DEFAULT = false

/** True when the environment turns Developer features on: only the exact value '1' counts. */
export function developerFromEnv(env: Record<string, string | undefined>): boolean {
  return env[DEVELOPER_ENV] === '1'
}
