// Проверка общего лимита попыток входа (миграция 076): все пути ввода пароля и кода считают попытку в базе,
// до проверки пароля; функция закрыта для сотрудников; логин хранится хешем.
// Запуск: node --experimental-strip-types scripts/verify-login-limit.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const policy = read('lib/api/rate-limit.ts').match(/LOGIN_ATTEMPTS_POLICY[^{]*\{ limit: (\d+), windowSeconds: (\d+) \}/);
assert.ok(policy && Number(policy[1]) <= 10 && Number(policy[2]) >= 600, 'лимит входа не ослаблен');

for (const [file, scope, secretCheck] of [
  ['app/auth/actions.ts', 'login', 'signInWithPassword('],
  ['app/api/v1/auth/login/route.ts', 'login', 'signInWithPassword('],
  ['app/api/v1/auth/password-reset/confirm/route.ts', 'reset', 'await confirmPasswordReset('],
]) {
  const src = read(file);
  const taken = src.indexOf(`takeLoginAttempt('${scope}'`);
  assert.ok(taken > 0, `${file}: нет общего лимита попыток`);
  assert.ok(taken < src.indexOf(secretCheck), `${file}: лимит проверяется до пароля или кода`);
  assert.ok(!src.includes('checkRateLimit('), `${file}: лимит в памяти вместо общего`);
}

const service = read('lib/auth/login-limit.ts');
assert.match(service, /createHash\('sha256'\)/, 'логин уходит в базу только хешем');
assert.match(service, /return checkRateLimit\(/, 'при сбое базы остается запасной счетчик');

const sql = read('supabase/migrations/076_login_attempts.sql');
assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
assert.match(sql, /REVOKE ALL ON TABLE public\.login_attempts FROM PUBLIC, anon, authenticated/);
assert.match(sql, /REVOKE ALL ON FUNCTION public\.crm_take_login_attempt\([^)]*\) FROM PUBLIC, anon, authenticated/);

console.log('verify-login-limit: OK');
