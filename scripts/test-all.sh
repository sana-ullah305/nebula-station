#!/usr/bin/env bash
# NEBULA STATION — Comprehensive Test Runner
# Mirrors StarNet's 364-step merge gate concept
# @license MIT
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SIDECAR_DIR="$PROJECT_ROOT/sidecar"
FRONTEND_DIR="$PROJECT_ROOT/frontend"

echo "============================================"
echo "  NEBULA STATION — Comprehensive Test Suite"
echo "============================================"
echo ""

# Track results
PASS=0
FAIL=0
RESULTS=""

run_suite() {
  local name="$1"
  local cmd="$2"
  local workdir="${3:-$PROJECT_ROOT}"
  
  echo "--------------------------------------------"
  echo "Running: $name"
  echo "--------------------------------------------"
  
  if (cd "$workdir" && eval "$cmd"); then
    echo "✓ PASSED: $name"
    PASS=$((PASS + 1))
    RESULTS="$RESULTS\n✓ $name"
  else
    echo "✗ FAILED: $name"
    FAIL=$((FAIL + 1))
    RESULTS="$RESULTS\n✗ $name"
  fi
  echo ""
}

# 1. Sidecar unit tests (existing 77)
run_suite "Sidecar unit tests (77)" "npm run test" "$SIDECAR_DIR"

# 2. Sidecar integration tests
run_suite "Sidecar integration tests" "node --test test/integration/*.test.js" "$SIDECAR_DIR"

# 3. Frontend unit tests (existing 25)
run_suite "Frontend unit tests (25)" "npm run test" "$FRONTEND_DIR"

# 4. Security tests
run_suite "Security tests" "node --test test/security/*.test.js" "$PROJECT_ROOT"

# 5. Performance tests
run_suite "Performance tests" "node --test test/perf/*.test.js" "$PROJECT_ROOT"

# 6. E2E tests (may require sidecar running)
run_suite "E2E tests (SSE connection)" "node --test test/e2e/*.test.js" "$PROJECT_ROOT" || true

# Summary
echo "============================================"
echo "  Test Suite Summary"
echo "============================================"
echo -e "$RESULTS"
echo ""
echo "Passed: $PASS"
echo "Failed: $FAIL"
echo "Total:  $((PASS + FAIL))"

if [ "$FAIL" -gt 0 ]; then
  echo ""
  echo "⚠️  Some tests failed. Review output above."
  exit 1
fi

echo ""
echo "✅ All test suites passed!"
exit 0
