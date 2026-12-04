'use strict';
/**
 * Portable dashboard files (.aiodash).
 *
 * One JSON document with the images inside it. There are no file names or paths
 * to follow, so a package cannot reach outside itself; everything in it is
 * untrusted and checked before any of it is stored.
 */

const fs = require('fs');
const M = require('../../themes/_shared/dashboard-model');

const FORMAT = 'aio-lcd-dashboard';
const FORMAT_VERSION = 1;
const EXTENSION = 'aiodash';
const MAX_PACKAGE_BYTES = 80 * 1024 * 1024;

/** Serialise a dashboard with its images. */
function pack(dashboard, appVersion = '') {
  return JSON.stringify({
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion,
    dashboard,
  });
}

const fail = (error) => ({ ok: false, error });

/**
 * @returns {{ok:true, dashboard:object, warnings:string[]} | {ok:false, error:string}}
 * The result has a new id, so importing never overwrites an existing design.
 */
function unpack(text) {
  if (typeof text !== 'string' || text.length > MAX_PACKAGE_BYTES) return fail('File is too large.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('Not a dashboard package: the file is damaged or not JSON.');
  }
  if (!data || data.format !== FORMAT) return fail('Not a dashboard package.');
  if (!Number.isInteger(data.formatVersion) || data.formatVersion < 1) {
    return fail('The package has no format version.');
  }
  if (data.formatVersion > FORMAT_VERSION) {
    return fail('This package was made by a newer version of the app.');
  }

  const dashboard = data.dashboard;
  const assets = (dashboard && dashboard.assets) || {};
  if (typeof assets !== 'object' || Array.isArray(assets)) return fail('The image list is malformed.');
  for (const [id, asset] of Object.entries(assets)) {
    if (!/^(img|asset)-[A-Za-z0-9-]{1,80}$/.test(id) || !M.checkAsset(asset)) {
      return fail('An image in the package is damaged or not PNG, JPG or WebP.');
    }
  }

  const result = M.validate(dashboard);
  if (!result.ok) return fail(`Invalid dashboard: ${result.errors.slice(0, 3).join('; ')}.`);

  const warnings = result.dashboard.layers
    .filter((l) => l.type === 'image' && !result.dashboard.assets[l.props.asset])
    .map((l) => `"${l.name}" has no image in the package.`);
  return { ok: true, dashboard: { ...result.dashboard, id: M.createDashboard().id }, warnings };
}

function readPackage(file) {
  try {
    if (fs.statSync(file).size > MAX_PACKAGE_BYTES) return fail('File is too large.');
    return unpack(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fail(`Could not read the file: ${err.code || err.message}`);
  }
}

module.exports = { pack, unpack, readPackage, FORMAT, FORMAT_VERSION, EXTENSION, MAX_PACKAGE_BYTES };
