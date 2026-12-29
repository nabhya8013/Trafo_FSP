import { execFileSync } from 'node:child_process';

// Read only from the disposable database used by the browser fixture.
export function readRecord(id) {
  const url = new URL(process.env.TFSP_PHASE5_DATABASE_URL);
  if (!url.pathname.startsWith('/phase5_test_') || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw Error('A disposable database and valid record ID are required');
  }
  const script = `import os,sys,json,psycopg
with psycopg.connect(os.environ['TFSP_PHASE5_DATABASE_URL'].replace('postgresql+psycopg:', 'postgresql:')) as db:
 row=db.execute('SELECT payload,transformer_id,project_id FROM commissioning_records WHERE id=%s AND deleted_at IS NULL',(sys.argv[1],)).fetchone()
 print(json.dumps({'payload':row[0],'transformerId':str(row[1]) if row[1] else None,'projectId':str(row[2]) if row[2] else None} if row else None))`;
  const row = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-c', script, id], { encoding: 'utf8' }));
  if (!row) throw Error('Record absent from PostgreSQL: ' + id);
  return row;
}
