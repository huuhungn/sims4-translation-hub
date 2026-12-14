// Run once by `scripts/run-tests.mjs --db` before the test files: rebuilds the TEST database schema from
// db/migrations. If the migrator aborts on the empty DB, the error names the migration (see W0-08a step 8).
import { migrateFreshTestDatabase } from './harness';

migrateFreshTestDatabase().then(
  () => {
    console.log('tests/db/setup: test database migrated from an empty schema.');
    process.exit(0);
  },
  (error) => {
    console.error('tests/db/setup: migrating the empty test database failed.', error);
    process.exit(1);
  },
);
