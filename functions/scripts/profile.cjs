'use strict';

const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');

async function provisionStaff(db, account, role, name) {
  if (!account.email || !account.emailVerified || account.disabled) {
    throw new Error('Akun staf harus aktif dan emailnya sudah terverifikasi.');
  }
  const email = account.email.toLowerCase();

  const ref = db.collection('users').doc(account.uid);
  return db.runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data();
    const timestamp = FieldValue.serverTimestamp();
    if (existing?.role === role) {
      if (existing.email === email) return false;
      tx.update(ref, { email, updatedAt: timestamp });
      return true;
    }

    if (!existing) {
      const displayName = (name ?? account.displayName ?? '').trim();
      if (!displayName || displayName.length > 100) {
        throw new Error('Masukkan nama staf, maksimal 100 karakter.');
      }
      tx.create(ref, {
        displayName,
        role,
        email,
        accountStatus: 'active',
        nim: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return true;
    }

    if (existing.role !== 'praktikan' || existing.accountStatus !== 'active' || !existing.nim) {
      throw new Error('Gunakan akun baru atau profil praktikan yang aktif.');
    }
    const collections = ['enrollments', 'attendances', 'permits', 'reviews', 'fines', 'payments'];
    const records = await Promise.all(
      collections.map((collection) =>
        tx.get(db.collection(collection).where('studentUid', '==', account.uid).limit(1)),
      ),
    );
    if (records.some((record) => !record.empty)) {
      throw new Error('Akun sudah memiliki catatan akademik. Gunakan akun staf terpisah.');
    }
    const key = db.collection('studentKeys').doc(existing.nim);
    const reservation = (await tx.get(key)).data();
    if (reservation && reservation.studentUid !== account.uid) {
      throw new Error('Klaim NIM tidak cocok dengan akun.');
    }
    tx.update(ref, { role, email, nim: null, updatedAt: timestamp });
    if (reservation) tx.delete(key);
    return true;
  });
}

async function syncEmails(db, auth) {
  let cursor;
  let updated = 0;
  let failed = 0;
  do {
    let query = db.collection('users').where('role', 'in', ['aslab', 'asisten']).limit(100);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    for (const profile of page.docs) {
      if (profile.get('email')) continue;
      try {
        const account = await auth.getUser(profile.id);
        if (!account.email || !account.emailVerified) {
          throw new Error('Email terverifikasi tidak tersedia.');
        }
        const changed = await db.runTransaction(async (tx) => {
          const latest = (await tx.get(profile.ref)).data();
          if (!latest || !['aslab', 'asisten'].includes(latest.role) || latest.email) return false;
          tx.update(profile.ref, {
            email: account.email.toLowerCase(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          return true;
        });
        if (changed) updated += 1;
      } catch {
        failed += 1;
        console.error(`Periksa email Auth untuk UID ${profile.id}.`);
      }
    }
    cursor = page.size === 100 ? page.docs.at(-1) : undefined;
  } while (cursor);
  console.log(`Email diisi: ${updated}. Perlu ditinjau: ${failed}.`);
  if (failed) process.exitCode = 1;
}

async function main() {
  const [, , action, uid, value, ...extra] = process.argv;
  const projectId = process.env.GOOGLE_CLOUD_PROJECT;
  const roles = new Map([
    ['provisionAssistant', 'asisten'],
    ['provisionAslab', 'aslab'],
  ]);
  const sync = action === 'syncEmails';
  if (
    !projectId ||
    extra.length ||
    (sync ? uid !== undefined : !uid || uid.includes('/')) ||
    (!sync && !roles.has(action) && action !== 'setAccountStatus')
  ) {
    throw new Error(
      'Atur GOOGLE_CLOUD_PROJECT. Gunakan profile.cjs syncEmails atau profile.cjs <provisionAssistant|provisionAslab|setAccountStatus> <uid> [nama|status].',
    );
  }

  const app = initializeApp({ credential: applicationDefault(), projectId });
  const db = getFirestore(app);
  if (sync) {
    await syncEmails(db, getAuth(app));
    return;
  }
  if (roles.has(action)) {
    const account = await getAuth(app).getUser(uid);
    const changed = await provisionStaff(db, account, roles.get(action), value);
    console.log(changed ? 'Profil staf siap.' : 'Profil staf sudah sesuai.');
    return;
  }

  if (value !== 'active' && value !== 'disabled') throw new Error('Gunakan active atau disabled.');
  await db.collection('users').doc(uid).update({
    accountStatus: value,
    updatedAt: FieldValue.serverTimestamp(),
  });
  console.log('Status profil diperbarui.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { provisionStaff, syncEmails };
