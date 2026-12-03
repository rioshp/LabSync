import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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

const heading = { kelas: 'Bulk Kelas', praktikan: 'Bulk Praktikan', asprak: 'Bulk Asprak' };
const saveEntity = { kelas: 'Kelas Valid', praktikan: 'Praktikan', asprak: 'Penugasan Valid' };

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
  const insets = useSafeAreaInsets();
  const { uid, labs, courses, classes, retry, attempt } = useManagement({
    activeLabs: kind === 'kelas',
    courses: kind === 'kelas',
    classes: kind !== 'kelas',
  });
  const [courseId, setCourseId] = useState('');
  const [rows, setRows] = useState<StageRow[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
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

  const choiceLabelById = new Map(choices.map((item) => [item.id, item.label]));
  const hasFailed = rows.some(
    (row, index) =>
      row.accepted && row.result?.state === 'failed' && checks[index].code === 'valid',
  );
  const saveButtonLabel =
    accepted > 0 ? `Simpan ${accepted} ${saveEntity[kind]}` : `Simpan ${saveEntity[kind]}`;

  return (
    <View style={local.root}>
      <Page detail title={heading[kind]} subtitle="Tinjau dan koreksi baris sebelum menyimpan." backdrop="topo">
        <Feedback
          loading={activeSources.some((source) => source.loading)}
          error={activeSources.find((source) => source.error)?.error ?? null}
          offline={activeSources.some((source) => source.offline)}
          retry={retry}
        />

        {kind === 'kelas' ? (
          <Card>
            <OptionPicker
              label="Mata kuliah acuan"
              selected={selectedCourse}
              onSelect={setCourseId}
              choices={sortByName(courseList).map((item) => ({ id: item.id, label: item.name }))}
              disabled={action.busy}
            />
            <View style={local.twoColRow}>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy}
                onPress={() => void shareTemplate()}
                style={({ pressed }) => [
                  local.pillOutlineBtn,
                  action.busy && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.pillOutlineText}>Unduh Template</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy || !dataReady || !selectedCourse}
                onPress={() => void importFile()}
                style={({ pressed }) => [
                  local.pillPrimaryBtn,
                  (action.busy || !dataReady || !selectedCourse) && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.pillPrimaryText}>
                  {action.busy && progress ? 'Memuat...' : 'Pilih CSV'}
                </Text>
              </Pressable>
            </View>
            {progress ? (
              <Text accessibilityLiveRegion="polite" style={styles.muted}>
                {progress}
              </Text>
            ) : null}
            <AuthError message={action.error} />
          </Card>
        ) : (
          <View style={local.topBarWrap}>
            <View style={local.twoColRow}>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy}
                onPress={() => void shareTemplate()}
                style={({ pressed }) => [
                  local.pillOutlineBtn,
                  action.busy && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.pillOutlineText}>Unduh Template</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy || !dataReady}
                onPress={() => void importFile()}
                style={({ pressed }) => [
                  local.pillPrimaryBtn,
                  (action.busy || !dataReady) && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.pillPrimaryText}>
                  {action.busy && progress ? 'Memuat...' : 'Pilih CSV'}
                </Text>
              </Pressable>
            </View>
            {progress ? (
              <Text accessibilityLiveRegion="polite" style={styles.muted}>
                {progress}
              </Text>
            ) : null}
            <AuthError message={action.error} />
          </View>
        )}

        {rows.length > 0 ? (
          <>
            <View style={local.pillStrip}>
              <Text style={local.pillDark}>Valid: {validCount}</Text>
              {incompleteCount > 0 ? (
                <Text style={local.pillPaper}>Lengkapi: {incompleteCount}</Text>
              ) : null}
              {rejectedCount > 0 ? (
                <Text style={local.pillDanger}>Ditolak: {rejectedCount}</Text>
              ) : null}
            </View>

            <View style={local.quickRow}>
              <Pressable
                accessibilityRole="button"
                disabled={action.busy}
                onPress={selectValid}
                style={({ pressed }) => [
                  local.quickPill,
                  action.busy && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.quickPillText}>Terima valid</Text>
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
                  local.quickPillDanger,
                  action.busy && local.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={local.quickPillText}>Tolak bermasalah</Text>
              </Pressable>
              {hasFailed ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={action.busy}
                  onPress={() => void save(true)}
                  style={({ pressed }) => [
                    local.quickPill,
                    action.busy && local.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={local.quickPillText}>Coba gagal</Text>
                </Pressable>
              ) : null}
            </View>

            {notice ? (
              <View style={local.noticeBox}>
                <Text accessibilityLiveRegion="polite" style={styles.text}>
                  {notice}
                </Text>
              </View>
            ) : null}
          </>
        ) : notice ? (
          <Card title={notice} />
        ) : null}

        {rows.map((row, index) => {
          const stage = checks[index];
          const saved = row.result?.state === 'saved';
          const disabled = action.busy || saved;
          const isValid = stage.code === 'valid';
          const isProblem = !saved && !isValid;
          const showEditor = !saved && (isProblem || !!expandedIds[row.id]);
          const targetLabel = stage.targetId ? (choiceLabelById.get(stage.targetId) ?? '') : '';

          const rowTitle =
            kind === 'kelas'
              ? `Baris ${index + 1} · ${row.values[0] || 'Tanpa nama'}${targetLabel ? ` · ${targetLabel}` : ''}`
              : kind === 'praktikan'
                ? `${row.values[1] || `Baris ${index + 1}`} · ${stage.person?.displayName ?? 'Tidak ditemukan'}`
                : `${row.values[1] || `Baris ${index + 1}`}${targetLabel ? ` · ${targetLabel}` : ''}`;

          const statusText =
            row.result?.message ??
            (isValid
              ? row.accepted
                ? targetLabel && kind !== 'kelas'
                  ? `Tujuan: ${targetLabel} · Siap disimpan`
                  : 'Diterima · Siap disimpan'
                : 'Ditolak · Tidak akan disimpan'
              : stage.message);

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
            <View key={row.id} style={local.rowCard}>
              <View style={local.rowHead}>
                <View style={local.flexOne}>
                  <Text style={local.rowTitle} numberOfLines={2}>
                    {rowTitle}
                  </Text>
                  <Text
                    style={[
                      local.rowStatus,
                      saved
                        ? local.textSuccess
                        : isProblem
                          ? local.textDanger
                          : undefined,
                    ]}
                  >
                    {statusText}
                  </Text>
                </View>
                {!saved && isValid ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      setExpandedIds((prev) => ({ ...prev, [row.id]: !prev[row.id] }))
                    }
                    style={({ pressed }) => [local.editChip, pressed && styles.pressed]}
                  >
                    <Text style={local.editChipText}>{showEditor ? 'Tutup' : 'Ubah'}</Text>
                  </Pressable>
                ) : null}
              </View>

              {stage.nameMismatch ? (
                <Text style={local.rowStatus}>Nama di CSV berbeda dari profil akun.</Text>
              ) : null}

              {showEditor ? (
                <View style={local.editorWrap}>
                  {kind === 'kelas' ? (
                    <>
                      <AuthField
                        label="Nama kelas"
                        value={row.values[0]}
                        onChangeText={(value) => edit(0, value)}
                        editable={!disabled}
                      />
                      <OptionPicker
                        label="Pilih ruangan lab"
                        selected={stage.targetId ?? ''}
                        choices={choices}
                        disabled={disabled}
                        onSelect={(selectedId) => patchRow(index, { selectedId, result: undefined })}
                      />
                      <AuthField
                        label="Zona waktu IANA (opsional)"
                        value={row.values[2]}
                        onChangeText={(value) => edit(2, value)}
                        placeholder="Asia/Jakarta"
                        autoCapitalize="none"
                        editable={!disabled}
                      />
                    </>
                  ) : (
                    <>
                      <OptionPicker
                        label="Pilih kelas tujuan"
                        selected={stage.targetId ?? ''}
                        choices={choices}
                        disabled={disabled}
                        onSelect={(selectedId) => patchRow(index, { selectedId, result: undefined })}
                      />
                      <AuthField
                        label={kind === 'praktikan' ? 'NIM' : 'Email'}
                        value={row.values[1]}
                        onChangeText={(value) => edit(1, value)}
                        autoCapitalize="none"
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
                </View>
              ) : null}

              {!saved ? (
                <View style={local.twoColRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: row.accepted }}
                    disabled={disabled}
                    onPress={() => patchRow(index, { accepted: true })}
                    style={({ pressed }) => [
                      local.decisionBtn,
                      row.accepted && isValid && local.decisionBtnActive,
                      disabled && local.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        local.decisionText,
                        row.accepted && isValid && local.decisionTextActive,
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
                      local.decisionBtnReject,
                      !row.accepted && local.decisionBtnRejectActive,
                      disabled && local.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={local.decisionText}>Tolak</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}

        {rows.length > 0 ? <View style={{ height: 84 }} /> : null}
      </Page>

      {rows.length > 0 ? (
        <View style={[local.stickyFooter, { paddingBottom: Math.max(insets.bottom + 12, 16) }]}>
          <AuthButton
            title={saveButtonLabel}
            disabled={!ready}
            busy={action.busy}
            onPress={() => void save()}
          />
        </View>
      ) : null}
    </View>
  );
}

const local = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: BrandColors.pageBackground,
  },
  topBarWrap: {
    gap: 8,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  pillOutlineBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  pillOutlineText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  pillPrimaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 999,
    backgroundColor: BrandColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  pillPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.paper,
  },
  pillStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pillDark: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.paper,
    backgroundColor: BrandColors.ink,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  pillPaper: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.paper,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  pillDanger: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.danger,
    backgroundColor: BrandColors.dangerSoft,
    borderWidth: 1,
    borderColor: BrandColors.danger,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
  },
  quickPillDanger: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: BrandColors.danger,
    backgroundColor: BrandColors.paper,
  },
  quickPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  noticeBox: {
    backgroundColor: BrandColors.paper,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  rowCard: {
    backgroundColor: BrandColors.paper,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BrandColors.line,
    padding: 14,
    gap: 10,
  },
  rowHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  rowStatus: {
    fontSize: 12,
    color: BrandColors.muted,
  },
  textDanger: {
    color: BrandColors.danger,
    fontWeight: '600',
  },
  textSuccess: {
    color: BrandColors.success,
    fontWeight: '700',
  },
  editChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: BrandColors.soft,
  },
  editChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  editorWrap: {
    gap: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: BrandColors.line,
  },
  decisionBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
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
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: BrandColors.danger,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  decisionBtnRejectActive: {
    backgroundColor: BrandColors.dangerSoft,
  },
  decisionText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  decisionTextActive: {
    color: BrandColors.paper,
  },
  stickyFooter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: 'rgba(236, 235, 231, 0.94)',
    borderTopWidth: 1,
    borderTopColor: BrandColors.line,
  },
  disabled: {
    opacity: 0.45,
  },
});
