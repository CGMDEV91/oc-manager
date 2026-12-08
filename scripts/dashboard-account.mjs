/** The dashboard user the installer creates: its name (admin unless you choose another) and its password, typed twice.
 *  No strength rule is forced: protecting your local environment is up to you. */

export const DEFAULT_USER = 'admin'
const USER = /^[A-Za-z0-9_.@-]{1,64}$/

/** The user name typed, or admin when left empty; null when it cannot be used. */
export function userName(typed) {
  const name = String(typed ?? '').trim()
  if (!name) return DEFAULT_USER
  return USER.test(name) ? name : null
}

/** Why the two passwords cannot be used, or '' when they can. */
export function passwordProblem(first, second) {
  if (!first) return 'The password cannot be empty'
  if (first !== second) return 'The passwords do not match'
  return ''
}

export const PASSWORD_NOTICE = [
  'No strength rule is forced: any password you choose is accepted.',
  'Protecting your local environment is up to you. A long, unique password is recommended,',
  'above all if you turn on Remote access.',
]
