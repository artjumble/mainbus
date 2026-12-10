import type { ThreadEvent } from './events'

/** What a notice starts with when unattended mode allowed a low-risk permission request by itself. */
export const AUTO_ALLOWED = 'Allowed by unattended mode'

/** True for the notice the engine records for each request unattended mode allowed (a prefix match also covers older events). */
export function isAutoAllowedNotice(event: ThreadEvent): boolean {
  return event.kind === 'notice' && event.text.startsWith(AUTO_ALLOWED)
}
