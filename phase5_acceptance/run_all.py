"""Run each browser group against its own newly created PostgreSQL database."""
import json
import os
import subprocess
import sys
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import psycopg
from psycopg import sql
from sqlalchemy.engine import make_url


def run_group(url, admin_url, directory, group):
    name = 'phase5_test_' + uuid.uuid4().hex
    target = Path(directory) / group
    with psycopg.connect(admin_url, autocommit=True) as admin:
        admin.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
        try:
            env = {**os.environ, 'PYTHON': sys.executable,
                   'TFSP_PHASE5_DATABASE_URL': url.set(database=name).render_as_string(hide_password=False),
                   'TFSP_PHASE5_EVIDENCE_DIR': str(target)}
            result = subprocess.run(['node', 'phase5_acceptance/run.mjs', '--group', group], env=env)
            path = target / 'browser-evidence.json'
            if path.exists():
                return result.returncode != 0, json.loads(path.read_text(encoding='utf-8'))
            return True, [{'group': group, 'requirementIds': [], 'check': 'Group startup',
                           'outcome': 'fail', 'evidence': 'Worker produced no evidence.'}]
        finally:
            # Only drop the uniquely named database created immediately above.
            admin.execute(sql.SQL('DROP DATABASE {}').format(sql.Identifier(name)))


def main():
    url = make_url(os.environ['TFSP_PHASE5_DATABASE_URL'])
    if not url.drivername.startswith('postgresql') or not (url.database or '').startswith('phase5_test_'):
        raise SystemExit('A disposable phase5_test_ PostgreSQL URL is required')
    admin_url = url.set(drivername='postgresql', database='postgres').render_as_string(hide_password=False)
    output = Path(os.environ.get('TFSP_PHASE5_EVIDENCE_DIR', 'artifacts/phase5'))
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='tfsp-phase5-groups-') as directory:
        # Two browsers reduce elapsed time without exhausting the CI runner.
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(lambda group: run_group(url, admin_url, directory, group), sys.argv[1:]))
    failed = any(failure for failure, _ in results)
    evidence = [item for _, entries in results for item in entries]
    (output / 'browser-evidence.json').write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8')
    linked = [json.dumps(item) for item in evidence if item['requirementIds']]
    (output / 'browser-evidence.jsonl').write_text(''.join(line + '\n' for line in linked), encoding='utf-8')
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
