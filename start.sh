#!/usr/bin/env bash
set -euo pipefail
echo "============================================"
echo "  SHINY CLEAN - تشغيل خادم المنظومة المحلي"
echo "============================================"
echo "افتح المتصفح على: http://localhost:${PORT:-3000}"
exec node --no-warnings server.mjs
