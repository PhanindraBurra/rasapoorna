/**
 * Secure Super Admin Bootstrap Procedure
 *
 * Usage (interactive - recommended):
 *   npm run bootstrap:admin
 *
 * Usage (environment variables - CI / automated provisioning):
 *   BOOTSTRAP_ADMIN_FULL_NAME="RasaPOS Admin" \
 *   BOOTSTRAP_ADMIN_USERNAME="superadmin" \
 *   BOOTSTRAP_ADMIN_EMAIL="admin@rasapoorna.com" \
 *   BOOTSTRAP_ADMIN_PHONE="9876543210" \
 *   BOOTSTRAP_ADMIN_PASSWORD="<strong-password>" \
 *   npm run bootstrap:admin
 *
 * No credentials are ever hardcoded in source code.
 */
const readline = require('readline');
const { withTransaction, closePool } = require('../config/db');
const { hashPassword } = require('../utils/crypto');
const { EMAIL_REGEX, USERNAME_REGEX, PHONE_REGEX, isStrongPassword } = require('../utils/validators');
const { logActivity } = require('../utils/activityLogger');

function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const stdin = process.stdin;
    let muted = false;

    const originalWrite = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (stringToWrite) => {
      if (muted) {
        if (stringToWrite.includes('\n') || stringToWrite.includes('\r')) {
          originalWrite(stringToWrite);
        }
      } else {
        originalWrite(stringToWrite);
      }
    };

    rl.question(question, (value) => {
      rl.close();
      resolve(value);
    });
    muted = true;
    stdin.resume();
  });
}

async function gatherInput() {
  const fromEnv = {
    fullName: process.env.BOOTSTRAP_ADMIN_FULL_NAME,
    username: process.env.BOOTSTRAP_ADMIN_USERNAME,
    email: process.env.BOOTSTRAP_ADMIN_EMAIL,
    phone: process.env.BOOTSTRAP_ADMIN_PHONE,
    password: process.env.BOOTSTRAP_ADMIN_PASSWORD,
  };

  if (fromEnv.fullName && fromEnv.username && fromEnv.email && fromEnv.password) {
    return fromEnv;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    console.log('\n=== RasaPOS Cloud: Bootstrap Initial Super Admin ===\n');
    const fullName = fromEnv.fullName || (await ask(rl, 'Full name: '));
    const username = fromEnv.username || (await ask(rl, 'Username (3-50 chars): '));
    const email = fromEnv.email || (await ask(rl, 'Email address: '));
    const phone = fromEnv.phone !== undefined ? fromEnv.phone : await ask(rl, 'Phone number (optional): ');
    rl.close();

    const password =
      fromEnv.password || (await askHidden('Strong password (min 8, upper/lower/digit/special): '));
    console.log('');

    return { fullName, username, email, phone, password };
  } catch (err) {
    rl.close();
    throw err;
  }
}

async function bootstrapAdmin() {
  try {
    const input = await gatherInput();

    if (!input.fullName || input.fullName.length < 2) {
      throw new Error('Full name must be at least 2 characters.');
    }
    if (!USERNAME_REGEX.test(input.username)) {
      throw new Error('Username must be 3-50 chars (letters, numbers, ., _, -).');
    }
    if (!EMAIL_REGEX.test(input.email)) {
      throw new Error('Please provide a valid email address.');
    }
    if (input.phone && !PHONE_REGEX.test(input.phone)) {
      throw new Error('Please provide a valid phone number.');
    }
    if (!isStrongPassword(input.password)) {
      throw new Error(
        'Password must be at least 8 characters and include uppercase, lowercase, number, and special character.'
      );
    }

    const passwordHash = await hashPassword(input.password);

    await withTransaction(async (client) => {
      const roleRes = await client.query(
        "SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN' LIMIT 1"
      );
      if (roleRes.rows.length === 0) {
        throw new Error('SUPER_ADMIN role not found. Run `npm run migrate` and `npm run seed` first.');
      }
      const roleId = roleRes.rows[0].id;

      const existingRes = await client.query(
        `
        SELECT id, username, email
        FROM users
        WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($2)
        LIMIT 1
        `,
        [input.username, input.email]
      );

      if (existingRes.rows.length > 0) {
        throw new Error(
          `A user already exists with matching username or email (existing username: ${existingRes.rows[0].username}). Bootstrap aborted to avoid overwriting existing accounts.`
        );
      }

      const inserted = await client.query(
        `
        INSERT INTO users (
          full_name, username, email, phone,
          password_hash, role_id, branch_id, pos_counter_id,
          is_active, password_updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, NULL, NULL, TRUE, NOW())
        RETURNING id, username, email
        `,
        [input.fullName, input.username, input.email, input.phone || null, passwordHash, roleId]
      );

      const admin = inserted.rows[0];

      await logActivity(
        {
          userId: admin.id,
          actorUserId: admin.id,
          activityType: 'ADMIN_BOOTSTRAPPED',
          description: 'Initial Super Admin account created via bootstrap script.',
          ipAddress: 'CLI',
        },
        client
      );

      console.log(`\n[BOOTSTRAP] Super Admin created successfully: ${admin.username} (${admin.email})`);
    });
  } finally {
    await closePool();
  }
}

bootstrapAdmin().catch((err) => {
  console.error('\n[BOOTSTRAP] Failed:', err.message);
  process.exit(1);
});
