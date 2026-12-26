#!/usr/bin/env bash
# Builds AI Footprint for Safari and installs it on this Mac.
#
#   cd extension && bash tools/install-safari.sh
#
# Needs: macOS 13 or later with Safari 17 or later, Xcode (free, Mac App Store), Node.js 20+.
# The copy it installs is signed for this Mac only, so Safari needs "Allow unsigned extensions"
# turned on (Safari > Settings > Developer). The Mac App Store version needs none of this.
# This is tools/safari-app.sh's "local" mode; see that script for the other builds.
set -euo pipefail
exec bash "$(dirname "$0")/safari-app.sh" local
