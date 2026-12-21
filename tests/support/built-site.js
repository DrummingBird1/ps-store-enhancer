/** Builds the website once per test file into a scratch folder (scripts/build-site.js) and returns that folder. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { build } = require("../../scripts/build-site.js");

let dir = null;
module.exports = function builtSite() {
  if (!dir) dir = build(fs.mkdtempSync(path.join(os.tmpdir(), "pse-site-")));
  return dir;
};
