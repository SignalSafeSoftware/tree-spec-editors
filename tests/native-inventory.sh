#!/usr/bin/env bash
set -euo pipefail
# Check every package on main and the complete affected set on pull requests.
locations=$(node scripts/workspaces.mjs)
WORKSPACE_PATHS="$locations" PYTHONPATH=.codex/skills/sonar-code-audit/scripts python - <<'PY'
from pathlib import Path
import json
import os
from verify_sonar import (coverage_inventory, coverage_policy, executable_files, property_values,
                          report_files, require_native_files, SourceOwnership)

root = Path.cwd()
policy = Path('sonar-coverage.json')
locations = json.loads(os.environ['WORKSPACE_PATHS'])
owners = set(locations)
selected = set(json.loads(os.environ['PACKAGES'])) if 'PACKAGES' in os.environ else owners
if not selected or not selected <= owners:
    raise ValueError('Missing or unknown packages')
if os.environ.get('GITHUB_EVENT_NAME') in ('push', 'workflow_dispatch') and selected != owners:
    raise ValueError('A branch or manual verification requires the entire family')

def owner(path):
    return next(name for name, directory in locations.items() if Path(path).is_relative_to(directory))

def included(path):
    return not path.startswith('packages/') or owner(path) in selected

scope = coverage_policy(root, policy)
reports = [name for name in scope.reports if included(name)]
for name in reports:
    if not name.startswith('packages/'):
        continue
    package = Path(locations[owner(name)])
    report = Path(name)
    if report.resolve(strict=True) != root / report or report.stat().st_nlink != 1:
        raise ValueError(f'Expected a single regular report at {name}')
    lines = report.read_text().splitlines(keepends=True)
    for index, line in enumerate(lines):
        if not line.startswith('SF:'):
            continue
        source = Path(line[3:].rstrip())
        path = source if source.is_relative_to(package) else package / source
        resolved = path.resolve(strict=True)
        resolved.relative_to(root / package)
        if resolved != root / path:
            raise ValueError(f'Non-canonical coverage source {source}')
        lines[index] = 'SF:' + str(resolved.relative_to(root)) + '\n'
    report.write_text(''.join(lines))

if selected == owners:
    eligible = coverage_inventory(root, policy)['eligibleFiles']
else:
    eligible = {path for path in executable_files(root) if included(path)}
    eligible.difference_update(scope.non_executable, scope.test_harnesses)
    require_native_files(eligible, report_files(root, reports))
    SourceOwnership(property_values(root)).verify(eligible, scope.test_harnesses)
print(len(eligible), 'eligible files with complete native coverage across', sorted(selected))
PY
