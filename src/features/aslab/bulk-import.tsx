import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { useLive } from '@/features/participation/data';
import { Card, Feedback, Page, styles } from '@/features/participation/ui';
import { mutate, mutationError, newRequestId } from '@/lib/mutations';
import { lookupStudent } from '@/lib/roster';
import { assignAsprak, lookupStaff } from '@/lib/staff';
import {
  csvTemplates,
  evaluateStaging,
  identityKey,
  parseBulkCsv,
  type BulkKind,
  type BulkLookup,
  type StageRow,
} from './csv';
import { sortByName, useManagement } from './management-data';
import { OptionPicker, useManagementAction } from './management-ui';

const heading = { kelas: 'Bulk kelas', praktikan: 'Bulk praktikan', asprak: 'Bulk Asprak' };

export function BulkClasses() {
  return <BulkImport kind="kelas" />;
}

export function BulkStudents() {
  return <BulkImport kind="praktikan" />;
}

export function BulkAsprak() {
  return <BulkImport kind="asprak" />;
}

function validIdentity(kind: 'praktikan' | 'asprak', value: string) {
  try {
    return identityKey(kind, value);
  } catch {
    return null;
  }
}

async function verifyIdentity(kind: 'praktikan' | 'asprak', key: string): Promise<BulkLookup> {
  try {
    if (kind === 'praktikan') {
      const person = await lookupStudent({ nim: key });
      if (person.studentUid && typeof person.displayName === 'string')
        return {
          state: 'found',
          person: { studentUid: person.studentUid, displayName: person.displayName, nim: key },
        };
    } else {
      const [person] = await lookupStaff('asisten', key);
      if (person) return { state: 'found', person };
      if ((await lookupStaff('aslab', key)).length) return { state: 'not_asprak' };
    }
    return { state: 'not_found' };
  } catch {
    return { state: 'lookup_failed' };
  }
}

function BulkImport({ kind }: { kind: BulkKind }) {
  const { uid, labs, courses, classes, retry, attempt } = useManagement({
    activeLabs: kind === 'kelas',
    courses: kind === 'kelas',
    classes: kind !== 'kelas',
  });
  const [courseId, setCourseId] = useState('');
  const [rows, setRows] = useState<StageRow[]>([]);
  const [lookup, setLookup] = useState<Record<string, BulkLookup>>({});
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const action = useManagementAction();
  const enrollments = useLive<{ id: string }[]>(
    uid,
    kind === 'praktikan' && uid
      ? {
          kind: 'list',
          path: 'enrollments',
          filters: [
            { field: 'aslabUid', value: uid },
            { field: 'status', value: 'active' },
          ],
        }
      : null,
    attempt,
  );
  const courseList = (courses.data ?? []).filter((item) => item.status === 'active');
  const classList = sortByName((classes.data ?? []).filter((item) => item.status === 'active'));
  const selectedCourse = courseList.some((item) => item.id === courseId) ? courseId : '';
  const options = {
    labs: labs.items,
    classes: classList,
    courseId: selectedCourse,
    lookup,
    enrollments: new Set((enrollments.data ?? []).map(({ id }) => id)),
  };
  const checks = evaluateStaging(kind, rows, options);
  const accepted = rows.filter((row) => row.accepted && row.result?.state !== 'saved').length;
  const validCount = rows.filter(
    (row, index) => row.result?.state === 'saved' || (row.accepted && checks[index].code === 'valid'),
  ).length;
  const incompleteCount = rows.filter(
    (row, index) => row.accepted && row.result?.state !== 'saved' && checks[index].code !== 'valid',
  ).length;
  const rejectedCount = rows.filter(
    (row) => !row.accepted && row.result?.state !== 'saved',
  ).length;
  const pending = rows.filter((row) => row.result?.state !== 'saved');
  const activeSources =
    kind === 'kelas' ? [labs, courses] : kind === 'praktikan' ? [classes, enrollments] : [classes];
  const dataReady = activeSources.every(
    (source) => !source.loading && !source.error && !source.offline,
  );
  const ready =
    dataReady &&
    accepted > 0 &&
    rows.every(
      (row, index) =>
        !row.accepted || row.result?.state === 'saved' || checks[index].code === 'valid',
    );
  const choices =
    kind === 'kelas'
      ? sortByName(labs.items).map((item) => ({ id: item.id, label: item.name }))
      : classList.map((item) => ({ id: item.id, label: `${item.courseName} — ${item.name}` }));

  function patchRow(index: number, patch: Partial<StageRow>) {
    setRows((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
    );
  }

  async function shareTemplate() {
    setNotice('');
    await action.run(async () => {
      const template = csvTemplates[kind];
      try {
        if (await Sharing.isAvailableAsync()) {
          const file = new File(Paths.cache, template.filename);
          file.create({ overwrite: true });
          file.write('\uFEFF' + template.text);
          await Sharing.shareAsync(file.uri, {
            mimeType: 'text/csv',
            UTI: 'public.comma-separated-values-text',
          });
          return;
        }
      } catch {
        setNotice('File tidak dapat dibagikan. Isi template disalin.');
      }
      await Clipboard.setStringAsync(template.text);
      setNotice((current) => current || 'Isi template disalin.');
    });
  }

  async function importFile() {
    setNotice('');
    await action.run(async () => {
      const choice = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });
      if (choice.canceled) return;
      const [asset] = choice.assets;
      if (!asset.name.toLowerCase().endsWith('.csv'))
        throw new Error('Pilih file dengan ekstensi .csv.');
      if (asset.size && asset.size > 1_000_000) throw new Error('File CSV terlalu besar.');
      const values = parseBulkCsv(await new File(asset.uri).text(), kind);
      const fresh = values.map((cells) => ({ id: newRequestId(), values: cells, accepted: true }));
      setLookup({});
      setRows(fresh);
      if (kind === 'kelas') {
        const staged = evaluateStaging(kind, fresh, options);
        setRows(
          fresh.map((row, index) => ({ ...row, accepted: staged[index].code !== 'duplicate' })),
        );
        return;
      }
      const keys = [
        ...new Set(
          values
            .map((cells) => validIdentity(kind, cells[1]))
            .filter((key): key is string => !!key),
        ),
      ];
      const found: Record<string, BulkLookup> = {};
      for (let index = 0; index < keys.length; index += 5) {
        setProgress(
          `Memverifikasi akun ${index + 1}–${Math.min(index + 5, keys.length)} dari ${keys.length}.`,
        );
        await Promise.all(
          keys.slice(index, index + 5).map(async (key) => {
            found[key] = await verifyIdentity(kind, key);
          }),
        );
        setLookup({ ...found });
      }
      const staged = evaluateStaging(kind, fresh, { ...options, lookup: found });
      setRows(
        fresh.map((row, index) => ({ ...row, accepted: staged[index].code !== 'duplicate' })),
      );
      setProgress('');
    });
  }

  async function verifyRow(row: StageRow) {
    if (kind === 'kelas') return;
    const key = validIdentity(kind, row.values[1]);
    if (!key) return;
    await action.run(async () => {
      const result = await verifyIdentity(kind, key);
      setLookup((current) => ({ ...current, [key]: result }));
    });
  }

  function selectValid() {
    const candidates = rows.map((row) =>
      row.result?.state === 'saved' ? row : { ...row, accepted: true },
    );
    const verified = evaluateStaging(kind, candidates, options);
    setRows(
      candidates.map((row, index) => ({ ...row, accepted: verified[index].code === 'valid' })),
    );
  }

  async function save(retryFailed = false) {
    if (!dataReady || (!retryFailed && !ready)) return;
    setNotice('');
    await action.run(async () => {
      const selectedRows = rows.flatMap((row, index) =>
        row.accepted &&
        row.result?.state !== 'saved' &&
        checks[index].code === 'valid' &&
        (!retryFailed || row.result?.state === 'failed')
          ? [{ row, check: checks[index], index }]
          : [],
      );
      let saved = 0;
      let failed = 0;
      const groups = new Map<string, typeof selectedRows>();
      for (const item of selectedRows) {
        const groupId = kind === 'asprak' ? item.check.targetId! : item.row.id;
        const group = groups.get(groupId) ?? [];
        group.push(item);
        groups.set(groupId, group);
      }
      for (const group of groups.values()) {
        const [item] = group;
        try {
          if (kind === 'kelas') {
            await mutate('createClass', {
              requestId: item.row.id,
              name: item.row.values[0],
              courseId: options.courseId,
              labId: item.check.targetId,
              timeZone: item.check.timeZone,
            });
          } else if (kind === 'praktikan') {
            const person = item.check.person;
            if (!person || !('studentUid' in person))
              throw new Error('Verifikasi Praktikan terlebih dahulu.');
            await mutate('addStudent', {
              classId: item.check.targetId,
              studentUid: person.studentUid,
            });
          } else {
            const assignees = group.map(({ check }) => {
              if (!check.person || !('uid' in check.person))
                throw new Error('Verifikasi Asprak terlebih dahulu.');
              return check.person.uid;
            });
            await assignAsprak(item.check.targetId!, assignees);
          }
          for (const row of group)
            patchRow(row.index, { result: { state: 'saved', message: 'Berhasil disimpan.' } });
          saved += group.length;
        } catch (error) {
          for (const row of group)
            patchRow(row.index, { result: { state: 'failed', message: mutationError(error) } });
          failed += group.length;
        }
      }
      setNotice(
        `${saved} tersimpan · ${failed} gagal · ${pending.length - selectedRows.length} dilewati.`,
      );
    });
  }

  return (
    <Page detail title={heading[kind]} subtitle="Tinjau dan koreksi baris sebelum menyimpan.">
      <Feedback
        loading={activeSources.some((source) => source.loading)}
        error={activeSources.find((source) => source.error)?.error ?? null}
        offline={activeSources.some((source) => source.offline)}
        retry={retry}
      />
      <Card title="File CSV">
        {kind === 'kelas' ? (
          <OptionPicker
            label="Pilih mata kuliah aktif"
            selected={selectedCourse}
            onSelect={setCourseId}
            choices={sortByName(courseList).map((item) => ({ id: item.id, label: item.name }))}
            disabled={action.busy}
          />
        ) : null}
        <View style={local.twoColRow}>
          <View style={local.flexOne}>
            <AuthButton
              title="Unduh Template"
              variant="outline"
              disabled={action.busy}
              onPress={() => void shareTemplate()}
            />
          </View>
          <View style={local.flexOne}>
            <AuthButton
              title="Pilih CSV"
              busy={action.busy && !!progress}
              disabled={action.busy || !dataReady || (kind === 'kelas' && !selectedCourse)}
              onPress={() => void importFile()}
            />
          </View>
        </View>
        {progress ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {progress}
          </Text>
        ) : null}
        <AuthError message={action.error} />
      </Card>
      {rows.length > 0 ? (
        <>
          <View style={local.summaryStrip}>
            <View style={local.summaryPill}>
              <Text style={local.summaryLabel}>Valid</Text>
              <Text style={[local.summaryValue, { color: BrandColors.success }]}>{validCount}</Text>
            </View>
            <View style={local.summaryPill}>
              <Text style={local.summaryLabel}>Lengkapi</Text>
              <Text style={local.summaryValue}>{incompleteCount}</Text>
            </View>
            <View style={local.summaryPill}>
              <Text style={local.summaryLabel}>Ditolak</Text>
              <Text style={[local.summaryValue, { color: BrandColors.danger }]}>
                {rejectedCount}
              </Text>
            </View>
          </View>
          <Card title={`${rows.length} baris · ${accepted} dipilih`}>
            <View style={local.twoColRow}>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy}
                onPress={selectValid}
                style={({ pressed }) => [
                  local.compactAction,
                  action.busy && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.compactActionText}>Terima valid</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy}
                onPress={() =>
                  setRows(
                    rows.map((row, index) =>
                      checks[index].code === 'valid' ? row : { ...row, accepted: false },
                    ),
                  )
                }
                style={({ pressed }) => [
                  local.compactActionDanger,
                  action.busy && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.compactActionText}>Tolak bermasalah</Text>
              </Pressable>
            </View>
            <AuthButton
              title="Simpan terpilih"
              disabled={!ready}
              busy={action.busy}
              onPress={() => void save()}
            />
            {rows.some(
              (row, index) =>
                row.accepted && row.result?.state === 'failed' && checks[index].code === 'valid',
            ) ? (
              <AuthButton
                title="Coba lagi yang gagal"
                variant="outline"
                disabled={action.busy}
                onPress={() => void save(true)}
              />
            ) : null}
            {notice ? (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                {notice}
              </Text>
            ) : null}
          </Card>
        </>
      ) : notice ? (
        <Card title={notice} />
      ) : null}
      {rows.map((row, index) => {
        const stage = checks[index];
        const disabled = action.busy || row.result?.state === 'saved';
        const edit = (indexOfCell: 0 | 1 | 2, value: string) => {
          const values = [...row.values] as StageRow['values'];
          values[indexOfCell] = value;
          patchRow(index, {
            values,
            result: undefined,
            ...(indexOfCell === (kind === 'kelas' ? 1 : 0) ? { selectedId: undefined } : {}),
          });
        };
        return (
          <Card key={row.id} title={`Baris ${index + 1}`}>
            <Text style={styles.muted}>{row.result?.message ?? stage.message}</Text>
            {stage.person ? (
              <Text style={styles.text}>Akun terverifikasi · {stage.person.displayName}</Text>
            ) : null}
            {stage.nameMismatch ? (
              <Text style={styles.muted}>Nama di CSV berbeda dari profil akun.</Text>
            ) : null}
            {row.result?.state === 'saved' ? null : (
              <>
                <AuthField
                  label="Nama kelas di CSV"
                  value={row.values[0]}
                  onChangeText={(value) => edit(0, value)}
                  editable={!disabled}
                />
                <OptionPicker
                  label={kind === 'kelas' ? 'Pilih ruangan aktif' : 'Pilih kelas aktif'}
                  selected={stage.targetId ?? ''}
                  choices={choices}
                  disabled={disabled}
                  onSelect={(selectedId) => patchRow(index, { selectedId, result: undefined })}
                />
                {kind === 'kelas' ? (
                  <AuthField
                    label="Zona waktu IANA (opsional)"
                    value={row.values[2]}
                    onChangeText={(value) => edit(2, value)}
                    placeholder="Asia/Jakarta"
                    autoCapitalize="none"
                    editable={!disabled}
                  />
                ) : (
                  <>
                    <AuthField
                      label={kind === 'praktikan' ? 'NIM' : 'Email'}
                      value={row.values[1]}
                      onChangeText={(value) => edit(1, value)}
                      autoCapitalize="none"
                      editable={!disabled}
                    />
                    <AuthField
                      label="Nama di CSV (opsional)"
                      value={row.values[2]}
                      onChangeText={(value) => edit(2, value)}
                      editable={!disabled}
                    />
                    <AuthButton
                      title="Verifikasi akun"
                      variant="outline"
                      disabled={disabled || !validIdentity(kind, row.values[1])}
                      onPress={() => void verifyRow(row)}
                    />
                  </>
                )}
                <View style={local.twoColRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: row.accepted }}
                    disabled={disabled}
                    onPress={() => patchRow(index, { accepted: true })}
                    style={({ pressed }) => [
                      local.decisionBtn,
                      row.accepted && local.decisionBtnActive,
                      disabled && local.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        local.decisionText,
                        row.accepted && local.decisionTextActive,
                      ]}
                    >
                      Terima
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: !row.accepted }}
                    disabled={disabled}
                    onPress={() => patchRow(index, { accepted: false })}
                    style={({ pressed }) => [
                      local.decisionBtn,
                      !row.accepted && local.decisionBtnReject,
                      disabled && local.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={local.decisionText}>Tolak</Text>
                  </Pressable>
                </View>
              </>
            )}
          </Card>
        );
      })}
    </Page>
  );
}

const local = StyleSheet.create({
  twoColRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flexOne: {
    flex: 1,
  },
  summaryStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  summaryPill: {
    flex: 1,
    backgroundColor: BrandColors.paper,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 10,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 2,
  },
  summaryLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: BrandColors.muted,
  },
  summaryValue: {
    fontSize: 18,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  compactAction: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  compactActionDanger: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: BrandColors.danger,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  compactActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  decisionBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  decisionBtnActive: {
    backgroundColor: BrandColors.ink,
    borderColor: BrandColors.ink,
  },
  decisionBtnReject: {
    borderWidth: 1.5,
    borderColor: BrandColors.danger,
    backgroundColor: BrandColors.paper,
  },
  decisionText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  decisionTextActive: {
    color: BrandColors.paper,
  },
  disabled: {
    opacity: 0.45,
  },
});
