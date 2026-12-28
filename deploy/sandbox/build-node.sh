#!/bin/sh
# Isolated builds have no workspace tool volume. Resolve Node only on the first Node command.
set -eu
export MISE_NO_CONFIG=1
exec mise exec --yes node@lts -- "${0##*/}" "$@"
