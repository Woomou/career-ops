#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: ./switch-profile.sh <role> [--lang zh|en]"
  echo
  echo "Roles:"
  find profiles -mindepth 1 -maxdepth 1 -type d -exec basename {} \; 2>/dev/null | sort | sed 's/^/  - /'
}

profile=""
lang="zh"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --lang)
      lang="${2:-}"
      shift 2
      ;;
    --lang=*)
      lang="${1#--lang=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      if [[ -z "$profile" ]]; then
        profile="$1"
        shift
      else
        echo "Unexpected argument: $1"
        usage
        exit 1
      fi
      ;;
  esac
done

if [[ -z "$profile" ]]; then
  usage
  exit 1
fi

if [[ "$lang" != "zh" && "$lang" != "en" ]]; then
  echo "Invalid language: $lang"
  usage
  exit 1
fi

src="profiles/$profile"
if [[ ! -d "$src" ]]; then
  echo "Unknown profile: $profile"
  usage
  exit 1
fi

for required in "cv.$lang.md" profile.yml _profile.md; do
  if [[ ! -f "$src/$required" ]]; then
    echo "Missing $src/$required"
    exit 1
  fi
done

cp "$src/cv.$lang.md" "cv.md"
cp "$src/profile.yml" "config/profile.yml"
cp "$src/_profile.md" "modes/_profile.md"

echo "Activated profile: $profile ($lang)"
echo "Run: npm run doctor"
