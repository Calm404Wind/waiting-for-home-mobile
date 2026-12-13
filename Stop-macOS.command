#!/bin/bash
exec /bin/bash "$(dirname "$0")/Start-macOS.command" --stop "$@"
