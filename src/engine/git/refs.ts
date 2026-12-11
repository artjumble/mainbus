/** Anything that runs `git <args>` in a folder: a GitRunner, or a wrapper around one. */
export type RefRunner = (args: string[], cwd: string) => Promise<{ code: number; stdout: string }>

/**
 * The commit each full ref name (`refs/heads/x`) points at, or null when it doesn't exist or isn't a commit, in one git
 * call instead of one `rev-parse --verify <ref>^{commit}` per ref.
 *
 * `for-each-ref <pattern>` matches by path prefix, so only an exact refname counts. A ref that points at something other
 * than a commit (an annotated tag) is looked up the old way, so it is peeled exactly as before.
 */
export async function resolveRefs(run: RefRunner, cwd: string, refs: string[]): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>(refs.map((r) => [r, null]))
  const out = await run(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(objecttype)', ...refs], cwd)
  if (out.code === 0) {
    for (const line of out.stdout.split(/\r?\n/)) {
      const [name, sha, type] = line.split('\0')
      if (name === undefined || sha === undefined || !found.has(name)) continue
      if (type === 'commit') {
        found.set(name, sha.trim())
      } else {
        const peeled = await run(['rev-parse', '--verify', '--quiet', `${name}^{commit}`], cwd)
        found.set(name, peeled.code === 0 ? peeled.stdout.trim() : null)
      }
    }
    return found
  }
  // The batch failed (an odd ref name, say): ask one by one, as before.
  for (const ref of refs) {
    const one = await run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd)
    found.set(ref, one.code === 0 ? one.stdout.trim() : null)
  }
  return found
}
