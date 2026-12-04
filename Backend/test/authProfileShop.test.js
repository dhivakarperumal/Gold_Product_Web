const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { getOwnProfile } = require('../src/modules/authModule');

test('own profile includes the linked registered gold shop name', async (context) => {
  const originalExecute = pool.execute;
  let query;
  let params;
  pool.execute = async (sql, values) => {
    query = sql;
    params = values;
    return [[{
      user_id: 'owner-user-id',
      username: 'owner',
      name: 'Owner',
      gold_shop_name: 'Saravana Shop',
      notification_preferences: null
    }]];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  const profile = await getOwnProfile('owner-user-id');

  assert.equal(profile.gold_shop_name, 'Saravana Shop');
  assert.deepEqual(params, ['owner-user-id']);
  assert.match(query, /LEFT JOIN gold_shops/);
  assert.match(query, /gold_shop\.shop_name AS gold_shop_name/);
});
