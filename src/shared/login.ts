// Shared by the engine and the renderer: pure functions only, no Node imports.
import type { LoginState } from './domain'

/** How every expired-login pause reason starts; a paused agent's card shows it. */
export const LOGIN_PAUSE_REASON = 'Claude login expired; resumes once you sign in again'

/** The banner's text; empty when the login works. */
export function loginBannerText(state: LoginState): string {
  if (state.kind !== 'expired') return ''
  const agents = state.paused > 0 ? ` ${state.paused} ${state.paused === 1 ? 'agent' : 'agents'} paused.` : ''
  return `Your Claude login has expired.${agents} Run \`claude auth login\` in a terminal (or \`claude setup-token\` for long unattended runs), then press "I've signed in".`
}

/** The notification's title and body, sent once when the login expires. */
export const LOGIN_EXPIRED_NOTIFICATION = {
  title: 'Claude login expired',
  body: 'Agents are paused. Run "claude auth login" (or "claude setup-token" for long unattended runs), then press "I\'ve signed in" in Mainbus.'
}

/** What a run the expired login paused starts with when it resumes. */
export const LOGIN_RESUME_TEXT = 'Mainbus paused you because the Claude login had expired. The user has signed in again; continue where you left off.'
