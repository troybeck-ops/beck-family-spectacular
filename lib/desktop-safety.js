'use strict';
function effectivePlaybackMode(desktopMode, configuredMode) {
  return desktopMode ? 'simulate' : (configuredMode || 'live');
}
function serverHost(desktopMode) {
  return desktopMode ? '127.0.0.1' : '0.0.0.0';
}
module.exports = { effectivePlaybackMode, serverHost };
