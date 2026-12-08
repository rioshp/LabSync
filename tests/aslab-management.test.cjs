const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTypeScript } = require('./load-typescript.cjs');

function fixture(initial = {}) {
  const records = new Map(Object.entries(initial));
  const firestore = {
    doc: (_db, ...parts) => parts.join('/'),
    getDocFromServer: async (ref) => ({ data: () => records.get(ref) }),
    serverTimestamp: () => 'server-now',
    runTransaction: async (_db, callback) => {
      const writes = [];
      const result = await callback({
        get: async (ref) => {
          assert.equal(writes.length, 0, 'all reads must precede writes');
          return { data: () => records.get(ref) };
        },
        set: (ref, value) => writes.push(() => records.set(ref, value)),
        update: (ref, changes) =>
          writes.push(() => records.set(ref, { ...records.get(ref), ...changes })),
      });
      writes.forEach((apply) => apply());
      return result;
    },
  };
  const input = {
    ...loadTypeScript('src/lib/firestore-input.ts'),
    firestoreSession: async () => ({ db: {}, uid: 'aslab' }),
  };
  const deps = { '@react-native-firebase/firestore': firestore, './firestore-input': input };
  const classes = loadTypeScript('src/lib/classes.ts', deps);
  const courses = loadTypeScript('src/lib/courses.ts', deps);
  const staff = loadTypeScript('src/lib/staff.ts', deps);
  const roster = loadTypeScript('src/lib/roster.ts', { ...deps, './firebase-error': {} });
  const csv = loadTypeScript('src/features/aslab/csv.ts', {
    '@/lib/classes': classes,
    '@/lib/firestore-input': input,
    '@/lib/staff': staff,
  });
  return { records, ...classes, ...courses, ...staff, ...roster, ...csv };
}

test('CSV accepts Excel BOM, both delimiters, CRLF and quoted multiline cells', () => {
  const { parseBulkCsv, csvTemplates } = fixture();
  assert.deepEqual(
    parseBulkCsv(
      '\uFEFFnama_kelas;nama_lab_tempat;timeZone\r\nPPK C1;"Lab; A ""Timur""";\r\n',
      'kelas',
    ),
    [['PPK C1', 'Lab; A "Timur"', '']],
  );
  assert.deepEqual(
    parseBulkCsv(
      'nama_kelas,nim,nama_lengkap\rPPK C1,0001,"Siti, Dewi\nNama Kedua"\r',
      'praktikan',
    ),
    [['PPK C1', '0001', 'Siti, Dewi\nNama Kedua']],
  );
  for (const [kind, template] of Object.entries(csvTemplates)) {
    assert.equal(parseBulkCsv(template.text, kind).length, 2);
  }
  assert.throws(
    () => parseBulkCsv('nama_kelas,nim,nama_lengkap\nPPK,01,"open', 'praktikan'),
    /belum ditutup/,
  );
  const row = 'PPK C1,0001,Peserta\n';
  const source = csvTemplates.praktikan.header.join(',') + '\n' + row.repeat(100);
  assert.equal(parseBulkCsv(source, 'praktikan').length, 100);
  assert.throws(() => parseBulkCsv(source + row, 'praktikan'), /100/);
  assert.throws(() => parseBulkCsv(csvTemplates.praktikan.text, 'asprak'), /Kolom CSV/);
});

test('Excel class import resolves a blank lab and saves only three accepted rows', async () => {
  const lab = { name: 'Lab A', aslabUid: 'aslab', status: 'active', activeClassCount: 0 };
  const data = fixture({
    'courses/course': { name: 'PPK', aslabUid: 'aslab', status: 'active', activeClassCount: 0 },
    'labs/lab-a': lab,
  });
  const csv =
    '\uFEFFnama_kelas;nama_lab_tempat;timeZone\r\nC1;LAB A;\r\nC2;Lab A;\r\nC3;;\r\nC1;Lab A;';
  const rows = data
    .parseBulkCsv(csv, 'kelas')
    .map((values, index) => ({ id: `row-${index}`, values, accepted: true }));
  const options = {
    labs: [{ id: 'lab-a', ...lab }],
    classes: [],
    courseId: 'course',
    lookup: {},
    enrollments: new Set(),
  };
  const stage = () => data.evaluateStaging('kelas', rows, options);
  assert.deepEqual(
    stage().map(({ code }) => code),
    ['valid', 'valid', 'incomplete', 'duplicate'],
  );
  rows[2].selectedId = 'lab-a';
  rows[3].accepted = false;
  const checked = stage();
  assert.deepEqual(
    checked.map(({ code }) => code),
    ['valid', 'valid', 'valid', 'duplicate'],
  );
  for (const [index, row] of rows.entries()) {
    if (!row.accepted) continue;
    await data.changeClass('createClass', {
      courseId: options.courseId,
      labId: checked[index].targetId,
      name: row.values[0],
      requestId: row.id,
      timeZone: checked[index].timeZone,
    });
  }
  assert.equal(data.records.get('labs/lab-a').activeClassCount, 3);
  assert.equal(data.records.get('courses/course').activeClassCount, 3);
  assert.equal([...data.records.keys()].filter((key) => key.startsWith('classes/')).length, 3);
});

test('Asprak staging enforces per-class quota and recalculates after deny or changing class', () => {
  const { evaluateStaging } = fixture();
  const rows = [1, 2, 3].map((n) => ({
    id: String(n),
    values: ['C1', `A${n}@EXAMPLE.TEST`, ''],
    accepted: true,
  }));
  const options = {
    labs: [],
    courses: [],
    courseId: '',
    enrollments: new Set(),
    classes: [
      { id: 'class-a', name: 'C1', status: 'active', asprakUids: [] },
      { id: 'class-b', name: 'C2', status: 'active', asprakUids: ['existing'] },
    ],
    lookup: Object.fromEntries(
      [1, 2, 3].map((n) => [
        `a${n}@example.test`,
        { state: 'found', person: { uid: 'a' + n, displayName: 'Asprak ' + n } },
      ]),
    ),
  };
  const codes = () => evaluateStaging('asprak', rows, options).map(({ code }) => code);
  assert.deepEqual(codes(), ['valid', 'valid', 'quota_exceeded']);
  rows[2].selectedId = 'class-b';
  assert.deepEqual(codes(), ['valid', 'valid', 'valid']);
  rows[2].selectedId = undefined;
  rows[0].accepted = false;
  assert.deepEqual(codes(), ['valid', 'valid', 'valid']);
});

test('35 participants resolve by NIM and save to their respective classes', async () => {
  const classes = ['C1', 'C2'].map((name) => ({
    id: name,
    name,
    status: 'active',
    labId: 'lab-a',
    aslabUid: 'aslab',
    assistantUid: 'aslab',
    activeStudentCount: 0,
  }));
  const initial = Object.fromEntries(classes.map((item) => [`classes/${item.id}`, item]));
  const csvRows = Array.from({ length: 35 }, (_, index) => {
    const studentUid = `student-${index}`;
    const displayName = `Peserta ${index + 1}`;
    const nim = String(index + 1).padStart(5, '0');
    initial[`studentKeys/${nim}`] = { studentUid };
    initial[`users/${studentUid}`] = {
      displayName,
      nim,
      role: 'praktikan',
      accountStatus: 'active',
    };
    return `${classes[index % 2].name},${nim},${displayName}`;
  });
  const data = fixture(initial);
  const input = [data.csvTemplates.praktikan.header.join(','), ...csvRows].join('\n');
  const rows = data
    .parseBulkCsv(input, 'praktikan')
    .map((values, index) => ({ id: `row-${index}`, values, accepted: true }));
  const lookup = Object.fromEntries(
    await Promise.all(
      rows.map(async ({ values: [, nim] }) => [
        nim,
        { state: 'found', person: await data.lookupStudent({ nim }) },
      ]),
    ),
  );
  const staged = data.evaluateStaging('praktikan', rows, {
    classes,
    labs: [],
    courseId: '',
    lookup,
    enrollments: new Set(),
  });
  assert.equal(staged.filter(({ code }) => code === 'valid').length, 35);
  for (const { targetId, person } of staged) {
    await data.changeEnrollment('addStudent', { classId: targetId, studentUid: person.studentUid });
  }
  assert.equal(data.records.get('classes/C1').activeStudentCount, 18);
  assert.equal(data.records.get('classes/C2').activeStudentCount, 17);
  assert.equal(data.records.get('enrollments/C1~student-0').nimSnapshot, '00001');
});

test('staging distinguishes ambiguous class names, duplicate accounts, and enrollment', () => {
  const { evaluateStaging } = fixture();
  const a = { id: 'a', name: 'C1', status: 'active' };
  const b = { id: 'b', name: 'C1', status: 'active' };
  const row = { id: '1', values: ['C1', '001', 'Nama CSV'], accepted: true };
  const options = {
    labs: [],
    classes: [a, b],
    courseId: '',
    enrollments: new Set(),
    lookup: {
      '001': {
        state: 'found',
        person: { studentUid: 'student', displayName: 'Nama sistem', nim: '001' },
      },
    },
  };
  assert.equal(evaluateStaging('praktikan', [row], options)[0].code, 'ambiguous_class');
  const chosen = { ...row, selectedId: 'a' };
  const codes = evaluateStaging('praktikan', [chosen, { ...chosen, id: '2' }], options);
  assert.equal(codes[0].person.displayName, 'Nama sistem');
  assert.equal(codes[0].nameMismatch, true);
  assert.equal(codes[1].code, 'duplicate');
  options.enrollments.add('a~student');
  assert.equal(evaluateStaging('praktikan', [chosen], options)[0].code, 'already_enrolled');
});

test('class CRUD keeps both master reference counts aligned and prevents premature archive', async () => {
  const data = fixture({
    'courses/course': { name: 'PPK', aslabUid: 'aslab', status: 'active', activeClassCount: 0 },
    'labs/lab': { name: 'Lab Satu', status: 'active', activeClassCount: 0, aslabUid: 'other' },
    'labs/new-lab': { name: 'Lab Dua', status: 'active', activeClassCount: 0 },
  });
  const params = { name: 'PPK C1', courseId: 'course', labId: 'lab', requestId: 'new' };
  const { id } = await data.changeClass('createClass', params);
  await data.changeClass('createClass', params);
  assert.equal(data.records.get('courses/course').activeClassCount, 1);
  assert.equal(data.records.get('labs/lab').activeClassCount, 1);
  assert.equal(data.records.get('classes/' + id).timeZone, 'Asia/Jakarta');
  await assert.rejects(data.changeCourse('archiveCourse', { courseId: 'course' }), /dipakai kelas/);
  await data.changeClass('updateClass', { ...params, classId: id, labId: 'new-lab' });
  assert.equal(data.records.get('labs/lab').activeClassCount, 0);
  assert.equal(data.records.get('labs/new-lab').activeClassCount, 1);
  await data.changeClass('archiveClass', { classId: id });
  assert.equal(data.records.get('courses/course').activeClassCount, 0);
  assert.equal(data.records.get('labs/new-lab').activeClassCount, 0);
  await data.changeCourse('archiveCourse', { courseId: 'course' });
  assert.equal(data.records.get('courses/course').status, 'archived');
});

test('global policy rejects values outside the Aslab form limits', () => {
  const location = loadTypeScript('src/lib/location.ts');
  const { DEFAULT_PRACTICUM_POLICY, readPracticumPolicy } = loadTypeScript(
    'src/lib/practicum-policy.ts',
    {
      '@react-native-firebase/firestore': {},
      './location': location,
      './firestore-input': {},
    },
  );
  assert.deepEqual(readPracticumPolicy(DEFAULT_PRACTICUM_POLICY), DEFAULT_PRACTICUM_POLICY);
  for (const invalid of [
    { radiusMeters: 5 },
    { radiusMeters: 150 },
    { gracePeriodMinutes: -1 },
    { fineAmount: -500 },
  ]) {
    assert.throws(() => readPracticumPolicy({ ...DEFAULT_PRACTICUM_POLICY, ...invalid }));
  }
  for (const policy of [
    { radiusMeters: 10, gracePeriodMinutes: 0, fineAmount: 0 },
    { radiusMeters: 100, gracePeriodMinutes: 120, fineAmount: 10000 },
  ])
    assert.deepEqual(readPracticumPolicy(policy), policy);
});

test('student transfer changes both enrollments and class counts while preserving history', async () => {
  const data = fixture({
    'classes/a': {
      aslabUid: 'aslab',
      assistantUid: 'aslab',
      activeStudentCount: 1,
      status: 'active',
    },
    'classes/b': {
      aslabUid: 'aslab',
      assistantUid: 'aslab',
      activeStudentCount: 0,
      status: 'active',
      labId: 'lab',
    },
    'enrollments/a~student': { classId: 'a', status: 'active' },
    'users/student': {
      role: 'praktikan',
      accountStatus: 'active',
      displayName: 'Peserta',
      nim: '1',
    },
    'attendances/session~student': { classId: 'a' },
    'sessions/session': { classId: 'a' },
  });
  await data.transferStudent('a', 'b', 'student');
  await data.transferStudent('a', 'b', 'student');
  assert.equal(data.records.get('classes/a').activeStudentCount, 0);
  assert.equal(data.records.get('classes/b').activeStudentCount, 1);
  assert.equal(data.records.get('enrollments/a~student').transferredToClassId, 'b');
  assert.equal(data.records.get('enrollments/b~student').transferredFromClassId, 'a');
  assert.equal(data.records.get('attendances/session~student').classId, 'a');
  assert.equal(data.records.get('sessions/session').classId, 'a');
});

test('cannot transfer last Asprak out of an open class or into a full class', async () => {
  const source = {
    aslabUid: 'aslab',
    status: 'active',
    asprakUids: ['first'],
    openSessionCount: 1,
  };
  const target = { aslabUid: 'aslab', status: 'active', asprakUids: ['second', 'third'] };
  const data = fixture({ 'classes/a': source, 'classes/b': target });
  await assert.rejects(data.transferAsprak('a', 'b', 'first'), /dua Asprak/);
  data.records.set('classes/b', { ...target, asprakUids: ['second'] });
  await assert.rejects(data.transferAsprak('a', 'b', 'first'), /sesi terbuka/);
  data.records.set('classes/a', { ...source, openSessionCount: 0 });
  await data.transferAsprak('a', 'b', 'first');
  assert.deepEqual(data.records.get('classes/a').asprakUids, []);
  assert.deepEqual(data.records.get('classes/b').asprakUids, ['second', 'first']);
});

test('Aslab can remove an Asprak unless it leaves an open session without any Asprak', async () => {
  const data = fixture({
    'classes/a': {
      aslabUid: 'aslab',
      status: 'active',
      asprakUids: ['first', 'second'],
      openSessionCount: 1,
    },
  });
  await data.removeAsprak('a', 'first');
  assert.deepEqual(data.records.get('classes/a').asprakUids, ['second']);
  await assert.rejects(data.removeAsprak('a', 'second'), /sesi terbuka/);
  data.records.set('classes/a', {
    ...data.records.get('classes/a'),
    openSessionCount: 0,
  });
  await data.removeAsprak('a', 'second');
  assert.deepEqual(data.records.get('classes/a').asprakUids, []);
});
