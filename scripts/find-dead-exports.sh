#!/usr/bin/env bash
# Manual dead-code audit, two passes:
#
#   1. A full-tree grep over `packages/` for exported function/const/class
#      symbols and where else (if anywhere) they're used (this file).
#   2. `knip` (see knip.jsonc), a real TypeScript import-graph analyzer with
#      broader scope — apps/, packages/e2e, scripts/, dagger/ — that the grep
#      pass below doesn't cover, plus unused deps/files/duplicate exports.
#
# The two overlap but aren't redundant: knip resolves the actual import
# graph (no same-name-export blind spot), but treats any reference — even a
# symbol only wired into another export in its own file — as "used", so it
# can't see the INTERNAL bucket below. Neither one is a CI gate — output
# needs a human before deleting anything. Run:
#   bun run audit:deadcode          # summary only — what usually matters
#   bun run audit:deadcode --full   # everything, unsummarized (old behavior)
#   bun run audit:deadcode | grep '^DEAD'
#
# Both passes' full output — the summary trims, but never discards — is
# always written to .cache/deadcode-audit.txt (gitignored) for follow-up.
#
# Grep-pass classifies each exported symbol:
#   DEAD      = no references anywhere, including inside their own file beyond
#               the declaration itself. Safe to delete outright. Always
#               printed in full: this is the actionable bucket.
#   INTERNAL  = no references outside the declaring file, but referenced again
#               inside that same file (e.g. wired into another exported value).
#               The code is alive; only the `export` keyword is pointless —
#               strip `export`, don't delete the body. High false-positive
#               rate in this repo (DI-seam defaults, schema composition,
#               documented extension registries) — summarized to a count by
#               default; see the log for the full list.
#   TESTONLY  = no references from non-test files outside their own file, but
#               referenced by at least one *.spec.ts/*.test.ts file somewhere in
#               scope (not necessarily its own colocated spec — this is a
#               full-tree match, so a same-named symbol tested elsewhere would
#               also count here; verify before deleting). Summarized to a
#               count by default.
#
# Known limitations (grep-based, not a real reference graph):
#   - Same-named exports in different files can mask each other: if file A and
#     file B both export `parse`, a reference to B's `parse` anywhere makes
#     A's `parse` look used too. This only produces false negatives (missed
#     dead code), never false positives, so it's safe in the "don't delete
#     live code" direction — but it means DEAD is a lower bound, not exhaustive.
#   - Only matches `export (async )?(function|const|class) <name>` at line
#     start. `export default`, `export type`/`interface`/`enum`, `export let`,
#     generator exports, and multi-declarator `export const a, b` aren't
#     picked up at all — silently skipped, not misclassified.
# The reference lookup below used to re-grep the whole tree once per
# exported symbol (~700+ full-tree greps). That's O(symbols * tree size)
# forked-process overhead and dominates the script's runtime. Instead:
# collect every declared symbol once, then tokenize the whole tree in a
# single awk pass, checking each identifier token against the symbol set.
# (Tried `grep -F -f patternfile` with all ~700 symbols as one bulk
# multi-pattern grep first — much faster, but GNU grep silently drops
# matches once the pattern file gets into the hundreds of entries, which
# is a false-negative risk this tool can't tolerate. awk's plain substring
# set-membership check doesn't have that failure mode.)
FULL=0
[ "$1" = "--full" ] || [ "$1" = "-v" ] && FULL=1

SCOPE="packages apps scripts"
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT
decls="$tmpdir/decls.tsv"   # symbol<TAB>declaring-file<TAB>nlocal
symbols="$tmpdir/symbols.txt"
refs="$tmpdir/refs.tsv"     # file<TAB>symbol (one bulk pass, all symbols)

mkdir -p .cache
logfile=".cache/deadcode-audit.txt"
: >"$logfile"

: >"$decls"
for f in $(find packages -name '*.ts' | grep -vE 'node_modules|dist|\.spec\.|\.test\.|/e2e/|\.d\.ts'); do
  grep -oE '^export (async )?(function|const|class) +[A-Za-z0-9_]+' "$f" 2>/dev/null | awk '{print $NF}' | sort -u | while read sym; do
    [ -z "$sym" ] && continue
    # distinguish "never referenced again, even locally" from "used
    # elsewhere in the same file" (e.g. `export const x = ...` then later
    # `export const y = defineThing({ ...x })`) — same signal as before.
    nlocal=$(grep -cw "$sym" "$f")
    printf '%s\t%s\t%s\n' "$sym" "$f" "$nlocal" >>"$decls"
  done
done

cut -f1 "$decls" | sort -u | grep -v '^$' >"$symbols"

treefiles=$(find $SCOPE -name '*.ts' -o -name '*.tsx' 2>/dev/null | grep -v node_modules | grep -v dist)
awk -v symfile="$symbols" '
  BEGIN {
    while ((getline s < symfile) > 0) want[s] = 1
    close(symfile)
  }
  {
    line = $0
    while (match(line, /[A-Za-z_][A-Za-z0-9_]*/)) {
      tok = substr(line, RSTART, RLENGTH)
      if (tok in want) print FILENAME "\t" tok
      line = substr(line, RSTART + RLENGTH)
    }
  }
' $treefiles | sort -u >"$refs"

awk -F'\t' '
  NR == FNR {
    key = $2 SUBSEP $1
    if (key in seen) next
    seen[key] = 1
    ref_files[$2] = ref_files[$2] SUBSEP $1
    next
  }
  {
    sym = $1; f = $2; nlocal = $3
    n = split(ref_files[sym], files, SUBSEP)
    nother = 0; nspec = 0
    for (i = 1; i <= n; i++) {
      rf = files[i]
      if (rf == "" || rf == f) continue
      if (rf ~ /\.spec\.ts/ || rf ~ /\.test\.ts/) nspec++
      else nother++
    }
    if (nother == 0) {
      if (nspec > 0) print "TESTONLY :: " sym " :: " f
      else if (nlocal + 0 > 1) print "INTERNAL :: " sym " :: " f
      else print "DEAD :: " sym " :: " f
    }
  }
' "$refs" "$decls" >"$tmpdir/grep-pass.txt"

cat "$tmpdir/grep-pass.txt" >>"$logfile"

if [ "$FULL" = 1 ]; then
  cat "$tmpdir/grep-pass.txt"
else
  grep '^DEAD ::' "$tmpdir/grep-pass.txt"
  ninternal=$(grep -c '^INTERNAL ::' "$tmpdir/grep-pass.txt")
  ntestonly=$(grep -c '^TESTONLY ::' "$tmpdir/grep-pass.txt")
  echo "INTERNAL :: $ninternal symbols (export-only, code is alive) — full list in $logfile"
  echo "TESTONLY :: $ntestonly symbols (referenced only from specs) — full list in $logfile"
fi

echo
echo "== knip (import-graph analysis; also covers apps/, scripts/, dagger/) =="
# knip exits 1 whenever it has findings to report — expected here, not a
# failure of the audit itself (see header: not a CI gate).
knip_out=$(bunx knip --no-progress 2>&1)
echo "$knip_out" >>"$logfile"

if [ "$FULL" = 1 ]; then
  echo "$knip_out"
else
  # High-signal sections stay in full (files/deps/duplicates are already
  # compact and rarely have false positives). "Unused exports"/"exported
  # types"/"exported enum members" are the noisy, false-positive-prone
  # buckets (DI seams, documented extension registries, schema composition)
  # — collapse those to their header (which already carries the count).
  echo "$knip_out" | awk -v logf="$logfile" '
    /^[A-Z][A-Za-z ]+\([0-9]+\)[[:space:]]*$/ {
      header = $0
      sub(/[[:space:]]+$/, "", header)
      noisy = (header ~ /^Unused exported (types|enum members|class members)/ || header ~ /^Unused exports/)
      print header
      if (noisy) print "  → full list in " logf
      next
    }
    { if (!noisy) print }
  '
fi
