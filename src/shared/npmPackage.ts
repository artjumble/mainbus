// What Mainbus is called on npm. The packaging scripts read the same name from packaging/npm/package.json.

/** The package a user installs. Its command is `mainbus`. */
export const NPM_PACKAGE = '@artjumble/mainbus'

/** The package that holds the built app for one `<os>-<arch>`. */
export const platformPackageName = (key: string) => `${NPM_PACKAGE}-${key}`
