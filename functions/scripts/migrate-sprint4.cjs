'use strict';

const { createHash } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const { parseArgs, isDeepStrictEqual } = require('node:util');
const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { Timestamp, getFirestore } = require('firebase-admin/firestore');

const VERSION = 1;
const POLICY = 'settings/practicumPolicy';
const HISTORY = ['attendances', 'permits', 'reviews', 'reviewSummaries'];
const LEGACY_SESSION = /^classes\/([^/]+)\/sessions\/([^/]+)$/;

function encode(value) {
  if (value instanceof Timestamp) return { $timestamp: [value.seconds, value.nanoseconds] };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype || '$timestamp' in value)
      throw new Error('Tipe nilai Firestore tidak didukung oleh manifest.');
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
  }
  if (value === undefined || (typeof value === 'number' && !Number.isFinite(value)))
    throw new Error('Nilai Firestore tidak dapat disalin ke manifest.');
  return value;
}

function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    if ('$timestamp' in value) return new Timestamp(...value.$timestamp);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  }
  return value;
}

function byId(data, collection) {
  return new Map(
    [...data].flatMap(([path, value]) => {
      const parts = path.split('/');
      return parts.length === 2 && parts[0] === collection ? [[parts[1], value]] : [];
    }),
  );
}

function validId(value) {
  return (
    typeof value === 'string' && !!value && !value.includes('/') && value !== '.' && value !== '..'
  );
}

async function plan(db, project, mapping, now = Timestamp.now()) {
  const input = new Map();
  const collections = [
    'users',
    'practicums',
    'studentLookups',
    'courses',
    'labs',
    'classes',
    'labSchedules',
    'enrollments',
    ...HISTORY,
  ];
  const snapshots = await Promise.all([
    ...collections.map((collection) => db.collection(collection).get()),
    db.collectionGroup('sessions').get(),
  ]);
  for (const snapshot of snapshots)
    for (const item of snapshot.docs) input.set(item.ref.path, item.data());
  const policy = (await db.doc(POLICY).get()).data();
  if (policy) input.set(POLICY, policy);

  const issues = [];
  const changes = new Map();
  const legacy = new Map();
  const users = byId(input, 'users');
  const courses = byId(input, 'courses');
  const labs = byId(input, 'labs');
  const classes = byId(input, 'classes');
  const enrollments = byId(input, 'enrollments');
  const permits = byId(input, 'permits');
  const rootSessions = byId(input, 'sessions');
  const activeEnrollmentCounts = new Map();
  for (const { classId, status } of enrollments.values()) {
    if (status === 'active')
      activeEnrollmentCounts.set(classId, (activeEnrollmentCounts.get(classId) ?? 0) + 1);
  }
  const pendingPermitCounts = new Map();
  for (const permit of permits.values()) {
    if (permit.status !== 'pending') continue;
    const key = `${permit.classId}/${permit.sessionId}`;
    pendingPermitCounts.set(key, (pendingPermitCounts.get(key) ?? 0) + 1);
  }
  const linkedSessions = new Map();
  const activeAslabs = [...users].filter(
    ([, data]) => data.role === 'aslab' && data.accountStatus === 'active',
  );
  const defaultOwner =
    mapping.defaultAslabUid ?? (activeAslabs.length === 1 ? activeAslabs[0][0] : null);
  function staff(uid, role) {
    return (
      validId(uid) && users.get(uid)?.role === role && users.get(uid)?.accountStatus === 'active'
    );
  }
  function issue(path, message) {
    issues.push({ path, message });
  }
  function change(path, after) {
    const before = input.has(path) ? encode(input.get(path)) : null;
    const value = encode(after);
    if (!isDeepStrictEqual(before, value)) changes.set(path, { path, before, after: value });
  }

  const sessionsByClass = new Map();
  for (const [path, data] of input) {
    const match = LEGACY_SESSION.exec(path);
    if (!match) continue;
    const [, classId, sessionId] = match;
    legacy.set(path, encode(data));
    const list = sessionsByClass.get(classId) ?? [];
    list.push({ path, sessionId, data });
    sessionsByClass.set(classId, list);
    if (!classes.has(classId)) issue(path, 'Kelas induk hilang.');
  }

  const rootByClass = new Map();
  for (const [sessionId, data] of rootSessions) {
    if (!classes.has(data.classId)) issue(`sessions/${sessionId}`, 'Kelas induk hilang.');
    const list = rootByClass.get(data.classId) ?? [];
    list.push({ sessionId, data });
    rootByClass.set(data.classId, list);
  }

  for (const [id, old] of byId(input, 'practicums')) legacy.set(`practicums/${id}`, encode(old));
  for (const [id, old] of byId(input, 'studentLookups'))
    legacy.set(`studentLookups/${id}`, encode(old));

  for (const [id, old] of labs) {
    const path = `labs/${id}`;
    const owner = mapping.labs?.[id]?.aslabUid ?? old.aslabUid ?? defaultOwner;
    if (!staff(owner, 'aslab')) {
      issue(path, 'Tentukan Aslab aktif dalam mapping labs.');
      continue;
    }
    if (
      !Number.isFinite(old.latitude) ||
      !Number.isFinite(old.longitude) ||
      Math.abs(old.latitude) > 90 ||
      Math.abs(old.longitude) > 180
    ) {
      issue(path, 'Koordinat lama tidak valid.');
      continue;
    }
    const { radiusMeters: _radius, ...data } = old;
    const next = { ...data, aslabUid: owner };
    labs.set(id, next);
    change(path, next);
  }

  function resolveCourse(id, owner, config, oldPracticum) {
    if (!validId(id)) return null;
    if (courses.has(id)) return courses.get(id);
    const name = config?.name ?? oldPracticum?.name;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) return null;
    const code = config?.code ?? '';
    if (typeof code !== 'string' || code.length > 30 || !staff(owner, 'aslab')) return null;
    const data = {
      name: name.trim().replace(/\s+/g, ' '),
      code,
      aslabUid: owner,
      status: oldPracticum?.status === 'archived' ? 'archived' : 'active',
      createdAt: oldPracticum?.createdAt ?? now,
      updatedAt: oldPracticum?.updatedAt ?? now,
      archivedAt: oldPracticum?.status === 'archived' ? (oldPracticum.archivedAt ?? now) : null,
    };
    courses.set(id, data);
    change(`courses/${id}`, data);
    return data;
  }

  const oldCourses = new Map();
  for (const [id, old] of byId(input, 'practicums')) {
    const config = mapping.courses?.[id] ?? {};
    const owner = config.aslabUid ?? defaultOwner;
    const suffix = createHash('sha256').update(id).digest('hex').slice(0, 32);
    const courseId = config.id ?? (owner ? `${owner}~legacy-${suffix}` : null);
    const course = resolveCourse(courseId, owner, config, old);
    if (!course || course.aslabUid !== owner) {
      issue(`practicums/${id}`, 'Tentukan pemetaan master mata kuliah dan Aslab aktif.');
      continue;
    }
    oldCourses.set(id, { courseId, owner });
  }

  for (const [id, old] of classes) {
    const path = `classes/${id}`;
    const config = mapping.classes?.[id] ?? {};
    const previous = sessionsByClass.get(id) ?? [];
    const oldPracticum = old.practicumId && input.get(`practicums/${old.practicumId}`);
    if (old.practicumId && !oldPracticum && !old.courseId && !config.courseId) {
      issue(path, 'Mata kuliah lama hilang. Tentukan courseId.');
      continue;
    }
    const legacyCourse = oldCourses.get(old.practicumId);
    const owner = config.aslabUid ?? old.aslabUid ?? legacyCourse?.owner ?? defaultOwner;
    const assigned = config.asprakUids ?? old.asprakUids ?? [];
    if ((owner && !staff(owner, 'aslab')) || (old.status === 'active' && !owner)) {
      issue(path, 'Tentukan Aslab aktif dalam mapping classes.');
      continue;
    }
    if (
      !Array.isArray(assigned) ||
      (!owner && assigned.length > 0) ||
      assigned.length > 2 ||
      new Set(assigned).size !== assigned.length ||
      assigned.some((uid) => !staff(uid, 'asisten'))
    ) {
      issue(path, 'Penugasan membutuhkan Aslab dan paling banyak dua Asprak aktif yang berbeda.');
      continue;
    }

    const previousIds = new Set(previous.map(({ sessionId }) => sessionId));
    const allSessions = [
      ...previous,
      ...(rootByClass.get(id) ?? []).filter(({ sessionId }) => !previousIds.has(sessionId)),
    ];
    const future = allSessions.filter(({ data }) => ['scheduled', 'open'].includes(data.status));
    const futureLabs = [...new Set(future.map(({ data }) => data.labId).filter(Boolean))];
    const labId = config.labId ?? old.labId ?? (futureLabs.length === 1 ? futureLabs[0] : null);
    const courseId = config.courseId ?? old.courseId ?? legacyCourse?.courseId ?? null;
    if (!validId(old.assistantUid) || typeof old.practicumName !== 'string') {
      issue(path, 'Snapshot kelas lama tidak lengkap.');
      continue;
    }
    const lab = labs.get(labId);
    const course = resolveCourse(courseId, owner, mapping.newCourses?.[courseId], oldPracticum);
    if (
      old.status === 'active' &&
      (lab?.status !== 'active' || course?.status !== 'active' || course.aslabUid !== owner)
    ) {
      issue(path, 'Kelas aktif membutuhkan mata kuliah dan lab aktif dengan pemetaan yang sah.');
      continue;
    }
    const { practicumId: _practicum, ...data } = old;
    const next = {
      ...data,
      aslabUid: owner,
      asprakUids: assigned,
      courseId: course ? courseId : null,
      courseName: course?.name ?? old.practicumName,
      labId,
      labName: lab?.name ?? '',
      activeStudentCount: activeEnrollmentCounts.get(id) ?? 0,
      unfinishedSessionCount: future.length,
    };
    classes.set(id, next);
    change(path, next);

    for (const item of previous) {
      const { path: source, sessionId, data: oldSession } = item;
      const target = `sessions/${sessionId}`;
      const unfinished = ['scheduled', 'open'].includes(oldSession.status);
      const chosenLab = unfinished
        ? (mapping.sessions?.[sessionId]?.labId ?? oldSession.labId ?? labId)
        : (oldSession.labId ?? null);
      if (linkedSessions.has(sessionId)) {
        issue(source, 'ID sesi juga digunakan oleh kelas lain.');
        continue;
      }
      linkedSessions.set(sessionId, id);
      if (unfinished && (chosenLab !== labId || labs.get(chosenLab)?.status !== 'active')) {
        issue(source, 'Pemetaan sesi aktif harus memakai lab aktif yang sama dengan kelas.');
        continue;
      }
      const { radiusMeters: _radius, ...session } = oldSession;
      const root = {
        ...session,
        classId: id,
        courseId: next.courseId,
        aslabUid: owner,
        labId: chosenLab,
        openedBy: oldSession.openedBy ?? null,
        closedBy: oldSession.closedBy ?? null,
        pendingPermitCount: pendingPermitCounts.get(`${id}/${sessionId}`) ?? 0,
      };
      if (input.has(target) && !isDeepStrictEqual(encode(input.get(target)), encode(root))) {
        issue(target, 'Dokumen root berbeda dari sesi sumber.');
        continue;
      }
      change(target, root);
      if (chosenLab && (unfinished || input.has(`labSchedules/${sessionId}`))) {
        const projection = `labSchedules/${sessionId}`;
        const original = input.get(projection);
        if (original && (original.classId !== id || original.sessionId !== sessionId)) {
          issue(projection, 'Proyeksi dimiliki sesi lain.');
          continue;
        }
        change(projection, {
          labId: chosenLab,
          classId: id,
          sessionId,
          aslabUid: owner,
          assistantUid: root.assistantUid,
          practicumName: next.practicumName,
          className: next.name,
          timeZone: next.timeZone,
          moduleTitle: root.moduleTitle,
          room: root.room,
          startsAt: root.startsAt,
          endsAt: root.endsAt,
          status: root.status,
          updatedAt: root.updatedAt ?? now,
        });
      }
    }
  }

  for (const [id, projection] of byId(input, 'labSchedules')) {
    const parent = linkedSessions.get(id) ?? rootSessions.get(id)?.classId;
    if (projection.sessionId !== id || parent !== projection.classId || !parent) {
      issue(`labSchedules/${id}`, 'Proyeksi tidak cocok dengan sesi sumber atau root.');
    }
  }

  for (const [id, old] of enrollments) {
    const parent = classes.get(old.classId);
    if (!parent) issue(`enrollments/${id}`, 'Enrollment tidak memiliki kelas.');
    else
      change(`enrollments/${id}`, {
        ...old,
        aslabUid: old.aslabUid ?? parent.aslabUid ?? null,
        labId: old.labId ?? parent.labId ?? null,
      });
  }

  for (const collection of HISTORY) {
    for (const [id, data] of byId(input, collection)) {
      const sessionId = collection === 'reviewSummaries' ? id : data.sessionId;
      const targetClass =
        linkedSessions.get(sessionId) ?? input.get(`sessions/${sessionId}`)?.classId;
      const path = `${collection}/${id}`;
      if (targetClass !== data.classId || !classes.has(data.classId)) {
        issue(path, 'Referensi riwayat tidak cocok dengan sesi dan kelas.');
        continue;
      }
      if (collection === 'attendances' || collection === 'permits') {
        change(path, {
          ...data,
          aslabUid: data.aslabUid ?? classes.get(data.classId).aslabUid ?? null,
        });
      }
    }
  }

  if (!policy) {
    if (!staff(defaultOwner, 'aslab'))
      issue(POLICY, 'Tentukan defaultAslabUid untuk seed kebijakan.');
    else
      change(POLICY, {
        radiusMeters: 30,
        gracePeriodMinutes: 15,
        fineAmount: 10000,
        updatedBy: defaultOwner,
        updatedAt: now,
      });
  }
  if (
    policy &&
    (!Number.isFinite(policy.radiusMeters) ||
      policy.radiusMeters < 10 ||
      policy.radiusMeters > 100 ||
      !Number.isInteger(policy.gracePeriodMinutes) ||
      policy.gracePeriodMinutes < 0 ||
      policy.gracePeriodMinutes > 120 ||
      !Number.isSafeInteger(policy.fineAmount) ||
      policy.fineAmount < 0)
  ) {
    issue(POLICY, 'Kebijakan yang sudah tersimpan tidak valid.');
  }
  const baseline = [...input].filter(
    ([path]) => !path.startsWith('users/') && !legacy.has(path) && !changes.has(path),
  );
  return {
    version: VERSION,
    project,
    issues,
    changes: [...changes.values()],
    required: baseline.map(([path, data]) => ({ path, after: encode(data) })),
    cleanup: [...legacy].map(([path, before]) => ({ path, before })),
    sessions: [...linkedSessions].map(([id, classId]) => ({ id, classId })),
  };
}

function verifyFormat(manifest, project) {
  if (
    manifest.version !== VERSION ||
    manifest.project !== project ||
    !['changes', 'cleanup', 'issues', 'required', 'sessions'].every((key) =>
      Array.isArray(manifest[key]),
    )
  ) {
    throw new Error('Versi atau project manifest tidak cocok.');
  }
  if (manifest.issues.length)
    throw new Error('Selesaikan konflik pada manifest dan jalankan plan lagi.');
  if (
    manifest.changes.some(
      ({ path }) =>
        typeof path !== 'string' ||
        (path !== POLICY &&
          !/^(labs|courses|classes|sessions|labSchedules|enrollments|attendances|permits)\/[^/]+$/.test(
            path,
          )),
    )
  ) {
    throw new Error('Manifest berisi target apply di luar skema migrasi.');
  }
  if (
    manifest.cleanup.some(
      ({ path }) =>
        typeof path !== 'string' ||
        !(/^(practicums|studentLookups)\/[^/]+$/.test(path) || LEGACY_SESSION.test(path)),
    )
  ) {
    throw new Error('Manifest berisi path cleanup di luar koleksi legacy.');
  }
}

async function actual(db, path) {
  const snapshot = await db.doc(path).get();
  return snapshot.exists ? encode(snapshot.data()) : null;
}

async function verifyLegacyInventory(db, manifest, cleanupAllowed) {
  const expected = new Map(manifest.cleanup.map(({ path, before }) => [path, before]));
  const snapshots = await Promise.all([
    db.collection('practicums').get(),
    db.collection('studentLookups').get(),
    db.collectionGroup('sessions').get(),
  ]);
  const prefix = /^(practicums|studentLookups)\/[^/]+$/;
  for (const snapshot of snapshots) {
    for (const item of snapshot.docs) {
      const { path } = item.ref;
      if (!prefix.test(path) && !LEGACY_SESSION.test(path)) continue;
      if (!expected.has(path)) throw new Error(`Data sumber baru setelah plan: ${path}.`);
      if (!isDeepStrictEqual(encode(item.data()), expected.get(path)))
        throw new Error(`Data sumber berubah: ${path}.`);
      expected.delete(path);
    }
  }
  if (!cleanupAllowed && expected.size)
    throw new Error(`Data sumber hilang setelah plan: ${expected.keys().next().value}.`);
}

async function verify(db, manifest, { cleanupAllowed = false } = {}) {
  for (const entry of [...manifest.changes, ...manifest.required]) {
    if (!isDeepStrictEqual(await actual(db, entry.path), entry.after))
      throw new Error(`Data hasil migrasi berbeda: ${entry.path}.`);
  }
  await verifyLegacyInventory(db, manifest, cleanupAllowed);
  for (const { id, classId } of manifest.sessions) {
    const session = await actual(db, `sessions/${id}`);
    if (session?.classId !== classId) throw new Error(`Sesi root tidak cocok: ${id}.`);
  }
}

async function writeChanges(db, manifest, command) {
  let entries;
  if (command === 'apply') {
    await verifyLegacyInventory(db, manifest, false);
    entries = manifest.changes;
  } else if (command === 'cleanup') {
    await verify(db, manifest, { cleanupAllowed: true });
    entries = manifest.cleanup.map((entry) => ({ ...entry, after: null }));
  } else if (command === 'restore') {
    entries = [
      ...manifest.cleanup.map(({ path, before }) => ({ path, before: null, after: before })),
      ...manifest.changes.map(({ path, before, after }) => ({
        path,
        before: after,
        after: before,
      })),
    ];
  } else {
    throw new Error('Operasi penulisan tidak dikenal.');
  }
  for (const { path, before, after } of entries) {
    const value = await actual(db, path);
    if (!isDeepStrictEqual(value, before) && !isDeepStrictEqual(value, after))
      throw new Error(`Target berubah setelah plan: ${path}.`);
  }

  for (let offset = 0; offset < entries.length; offset += 100) {
    const chunk = entries.slice(offset, offset + 100);
    await db.runTransaction(async (tx) => {
      const refs = chunk.map(({ path }) => db.doc(path));
      const current = await tx.getAll(...refs);
      chunk.forEach(({ path, before, after }, index) => {
        const value = current[index].exists ? encode(current[index].data()) : null;
        if (isDeepStrictEqual(value, after)) return;
        if (!isDeepStrictEqual(value, before)) throw new Error(`Data berubah: ${path}.`);
        if (after === null) tx.delete(refs[index]);
        else tx.set(refs[index], decode(after));
      });
    });
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      mapping: { type: 'string' },
      manifest: { type: 'string' },
      'confirm-project': { type: 'string' },
    },
  });
  const [command] = positionals;
  const { project, manifest: file, mapping } = values;
  if (
    positionals.length !== 1 ||
    !['plan', 'apply', 'verify', 'cleanup', 'restore'].includes(command) ||
    !project ||
    !file ||
    (command === 'plan' && !mapping)
  )
    throw new Error(
      'Gunakan migrate-sprint4.cjs <plan|apply|verify|cleanup|restore> --project ID --manifest FILE (plan: --mapping FILE).',
    );
  if (process.env.GOOGLE_CLOUD_PROJECT && process.env.GOOGLE_CLOUD_PROJECT !== project)
    throw new Error('GOOGLE_CLOUD_PROJECT berbeda dari --project.');
  if (['cleanup', 'restore'].includes(command) && values['confirm-project'] !== project)
    throw new Error(`${command} membutuhkan --confirm-project yang cocok dengan --project.`);

  const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId: project }));
  if (command === 'plan') {
    const manifest = await plan(db, project, JSON.parse(await readFile(mapping, 'utf8')));
    await writeFile(file, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(
      `Target: ${manifest.changes.length}. Legacy: ${manifest.cleanup.length}. Konflik: ${manifest.issues.length}.`,
    );
    if (manifest.issues.length) process.exitCode = 1;
    return;
  }
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  verifyFormat(manifest, project);
  if (command === 'verify') await verify(db, manifest, { cleanupAllowed: true });
  else await writeChanges(db, manifest, command);
  console.log(`${command} selesai untuk proyek ${project}.`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { plan, verify, verifyFormat, writeChanges };
