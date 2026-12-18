#!/usr/bin/env bash
# Builds the website and publishes it to the gh-pages branch, which GitHub Pages
# serves at https://ai-footprint.rishinkalra.com/ (the old address,
# https://rishinkalra.github.io/ai-footprint/, forwards to it).
# The domain needs one DNS record: CNAME ai-footprint -> rishinkalra.github.io
# Run from a clean main:
#   site/publish.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
"$root/site/build.sh"

# Publishing before the DNS record exists would take the website offline,
# because GitHub would forward visitors to an address that doesn't resolve.
# (dig's answer is read first: piping it into grep -q under pipefail could
# report a failure even when the record exists.)
domain="$(cat "$root/site/_site/CNAME")"
records="$(dig +short "$domain" CNAME || true)"
if ! grep -qi '^rishinkalra\.github\.io\.$' <<<"$records"; then
  echo "Not published: $domain has no CNAME record pointing to rishinkalra.github.io yet." >&2
  exit 1
fi

remote="$(git -C "$root" remote get-url origin)"
rev="$(git -C "$root" rev-parse --short HEAD)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

cp -R "$root/site/_site/." "$tmp/"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$root" config user.name)" -c user.email="$(git -C "$root" config user.email)" \
  commit -q -m "Publish website from $rev"
git push -q -f "$remote" gh-pages
echo "Published $rev to gh-pages"
