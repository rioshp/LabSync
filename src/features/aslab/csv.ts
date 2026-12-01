import { readTimeZone } from '@/lib/classes';
import { readNim } from '@/lib/firestore-input';
import { normalizeEmail, type Staff } from '@/lib/staff';
import type { Lab } from '@/features/labs/types';
import type { ManagedClass } from '@/lib/classes';
import type { StudentCandidate } from '@/lib/roster';

export const CSV_LIMIT = 100;

export const csvTemplates = {
  kelas: {
    filename: 'template_bulk_kelas.csv',
    header: ['nama_kelas', 'nama_lab_tempat', 'timeZone'],
    text: 'nama_kelas,nama_lab_tempat,timeZone\r\nPPK C1,Lab Pemrograman A,Asia/Jakarta\r\nPPK C2,Lab Pemrograman B,Asia/Jakarta\r\n',
  },
  praktikan: {
    filename: 'template_bulk_praktikan.csv',
    header: ['nama_kelas', 'nim', 'nama_lengkap'],
    text: 'nama_kelas,nim,nama_lengkap\r\nPPK C1,235150200111001,Budi Santoso\r\nPPK C2,235150200111002,Siti Aminah\r\n',
  },
  asprak: {
    filename: 'template_bulk_asprak.csv',
    header: ['nama_kelas', 'email', 'nama_lengkap'],
    text: 'nama_kelas,email,nama_lengkap\r\nPPK C1,asprak.andi@kampus.ac.id,Andi Pratama\r\nPPK C2,asprak.rina@kampus.ac.id,Rina Wijaya\r\n',
  },
} as const;

export type BulkKind = keyof typeof csvTemplates;
type CellValues = [string, string, string];

function readRows(csv: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let phase: 'text' | 'quoted' | 'closed' = 'text';

  function flushCell() {
    row.push(cell);
    cell = '';
    phase = 'text';
  }

  function flushRow() {
    flushCell();
    if (row.some((value) => value.trim())) {
      rows.push(row);
      if (rows.length > maxRows) throw new Error(`CSV maksimal ${CSV_LIMIT} baris data.`);
    }
    row = [];
  }

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (phase === 'quoted') {
      if (character !== '"') cell += character;
      else if (csv[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else phase = 'closed';
    } else if (character === delimiter) {
      flushCell();
    } else if (character === '\n') {
      flushRow();
    } else if (phase === 'closed') {
      if (character !== ' ' && character !== '\t')
        throw new Error('Ada karakter setelah kutip penutup dalam CSV.');
    } else if (character === '"') {
      if (cell.length) throw new Error('Kutip ganda tidak berada di awal kolom CSV.');
      phase = 'quoted';
    } else {
      cell += character;
    }
  }
  if (phase === 'quoted') throw new Error('Kutip ganda pada CSV belum ditutup.');
  if (cell.length || row.length || phase === 'closed') flushRow();
  return rows;
}

export function parseBulkCsv(input: string, kind: BulkKind): CellValues[] {
  if (input.length > 1_000_000) throw new Error('File CSV terlalu besar.');
  const csv = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = csv.split('\n').find((line) => line.trim());
  if (!first) throw new Error('File CSV kosong.');
  const expected = csvTemplates[kind].header;
  const delimiter = [',', ';'].find((candidate) => {
    try {
      const header = readRows(first, candidate, 1)[0];
      return (
        header.length === expected.length &&
        expected.every((field, index) => field.toLowerCase() === header[index].trim().toLowerCase())
      );
    } catch {
      return false;
    }
  });
  if (!delimiter) throw new Error(`Kolom CSV harus berurutan: ${expected.join(', ')}.`);
  const [, ...data] = readRows(csv, delimiter, CSV_LIMIT + 1);
  if (!data.length) throw new Error('File CSV belum berisi data.');
  return data.map((row, index) => {
    if (row.length > 3) throw new Error(`Baris data ${index + 1} memuat lebih dari tiga kolom.`);
    return [row[0]?.trim() ?? '', row[1]?.trim() ?? '', row[2]?.trim() ?? ''];
  });
}

export type StageRow = {
  id: string;
  values: CellValues;
  selectedId?: string;
  accepted: boolean;
  result?: { state: 'saved' | 'failed'; message: string };
};

export type BulkLookup =
  | { state: 'found'; person: StudentCandidate | Staff }
  | { state: 'not_found' | 'not_asprak' | 'lookup_failed' };

export function identityKey(kind: 'praktikan' | 'asprak', raw: string) {
  if (kind === 'praktikan') return readNim(raw);
  const value = normalizeEmail(raw);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('Format email tidak valid.');
  return value;
}

export type StageResult = {
  code: string;
  message: string;
  targetId?: string;
  person?: StudentCandidate | Staff;
  timeZone?: string;
  nameMismatch?: boolean;
};

const matchName = (name: string) => name.trim().toLocaleLowerCase('id-ID');

export function evaluateStaging(
  kind: BulkKind,
  rows: StageRow[],
  options: {
    labs: Lab[];
    classes: ManagedClass[];
    courseId: string;
    lookup: Record<string, BulkLookup>;
    enrollments: ReadonlySet<string>;
  },
): StageResult[] {
  const seen = new Set<string>();
  const stagedAsprak = new Map<string, number>();
  const choices = (kind === 'kelas' ? options.labs : options.classes).filter(
    (item) => item.status === 'active',
  );
  const byId = new Map(choices.map((item) => [item.id, item]));
  const byName = new Map<string, (Lab | ManagedClass)[]>();
  for (const item of choices) {
    const key = matchName(item.name);
    const matches = byName.get(key);
    if (matches) matches.push(item);
    else byName.set(key, [item]);
  }
  return rows.map((row) => {
    const [first, second, inputName] = row.values;
    if (row.result?.state === 'saved') return { code: 'saved', message: row.result.message };
    const matches = byName.get(matchName(kind === 'kelas' ? second : first)) ?? [];
    const target = row.selectedId
      ? byId.get(row.selectedId)
      : matches.length === 1
        ? matches[0]
        : undefined;
    const targetId = target?.id;
    const reject = (code: string, message: string): StageResult => ({ code, message, targetId });

    if (kind === 'kelas') {
      if (!options.courseId) return reject('incomplete', 'Pilih mata kuliah terlebih dahulu.');
      if (!first.trim() || first.trim().length > 100)
        return reject('incomplete', 'Nama kelas harus berisi 1–100 karakter.');
      if (!target)
        return reject(
          'incomplete',
          matches.length > 1 ? 'Nama lab ambigu. Pilih ruangan.' : 'Pilih ruangan aktif.',
        );
      let timeZone;
      try {
        timeZone = readTimeZone(row.values[2].trim() || undefined);
      } catch (error) {
        return reject('error', (error as Error).message);
      }
      const key = matchName(first);
      if (seen.has(key)) return reject('duplicate', 'Nama kelas duplikat dalam file.');
      if (row.accepted) seen.add(key);
      return { code: 'valid', message: 'Siap disimpan.', targetId: target.id, timeZone };
    }

    if (!target) {
      return reject(
        matches.length > 1 ? 'ambiguous_class' : 'class_not_found',
        matches.length > 1
          ? 'Nama kelas ambigu. Pilih kelas dengan mata kuliahnya.'
          : 'Pilih kelas aktif.',
      );
    }
    let key;
    try {
      key = identityKey(kind, second);
    } catch (error) {
      return reject('incomplete', (error as Error).message);
    }
    const outcome = options.lookup[key];
    if (!outcome) return reject('unverified', 'Verifikasi akun terlebih dahulu.');
    if (outcome.state !== 'found') {
      const text = {
        not_found: 'Akun aktif tidak ditemukan.',
        not_asprak: 'Akun yang ditemukan bukan Asprak.',
        lookup_failed: 'Verifikasi gagal. Periksa koneksi dan coba lagi.',
      };
      return reject(outcome.state, text[outcome.state]);
    }
    const person = outcome.person;
    const accountId = 'uid' in person ? person.uid : person.studentUid;
    const pair = `${target.id}~${accountId}`;
    if (seen.has(pair)) return reject('duplicate', 'Akun duplikat untuk kelas ini.');
    if (kind === 'praktikan' && options.enrollments.has(pair))
      return reject('already_enrolled', 'Praktikan sudah aktif di kelas ini.');
    if (kind === 'asprak' && 'asprakUids' in target) {
      if (target.asprakUids.includes(accountId))
        return reject('already_assigned', 'Asprak sudah ditugaskan ke kelas ini.');
      const accepted = stagedAsprak.get(target.id) ?? 0;
      if (target.asprakUids.length + accepted >= 2)
        return reject('quota_exceeded', 'Kuota dua Asprak untuk kelas ini sudah terisi.');
      if (row.accepted) stagedAsprak.set(target.id, accepted + 1);
    }
    if (row.accepted) seen.add(pair);
    const nameMismatch =
      !!inputName.trim() && matchName(inputName) !== matchName(person.displayName);
    return { code: 'valid', message: 'Siap disimpan.', targetId: target.id, person, nameMismatch };
  });
}
