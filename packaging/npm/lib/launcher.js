'use strict'

/**
 * Starts the Mainbus app for `mainbus` and `mainbus app`, and returns the exit code. A stub for now: the
 * platform packages that carry the app don't exist yet.
 * @param {string[]} args the arguments after `app`
 * @returns {number}
 */
function launch(args) {
  process.stderr.write("mainbus: launching the app from the npm package isn't available yet\n")
  return 2
}

module.exports = { launch }
