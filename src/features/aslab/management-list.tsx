import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AuthButton, AuthError } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { Card, Confirm, Feedback, Page, styles } from '@/features/participation/ui';
import type { Lab } from '@/features/labs/types';
import type { ManagedClass } from '@/lib/classes';
import type { Course } from '@/lib/courses';
import { mutate } from '@/lib/mutations';
import { lookupStaff, transferMaster, type Staff } from '@/lib/staff';
import { sortByName, useManagement } from './management-data';
import { OptionPicker, useManagementAction } from './management-ui';

export type ManageKind = 'labs' | 'courses' | 'classes';

type Item = (Lab | Course | ManagedClass) & { id: string; name: string; status: 'active' | 'archived' };
type Action = { item: Item; process: 'archive' | 'transfer' };

function formatItemMeta(kind: ManageKind, item: Item, classCountByCourse?: Map<string, number>): string {
  if (kind === 'labs') {
    const lab = item as Lab;
    const coords =
      typeof lab.latitude === 'number' && typeof lab.longitude === 'number'
        ? `${lab.latitude.toFixed(6)}, ${lab.longitude.toFixed(6)}`
        : 'Koordinat belum diatur';
    return lab.description ? `${lab.description} · ${coords}` : coords;
  }
  if (kind === 'courses') {
    const course = item as Course;
    const parts: string[] = [];
    if (course.code) parts.push(`Kode: ${course.code}`);
    const count = classCountByCourse?.get(course.id) ?? 0;
    parts.push(`${count} kelas aktif`);
    return parts.join(' · ');
  }
  const cls = item as ManagedClass;
  const students = cls.activeStudentCount ?? 0;
  const aspraks = (cls.asprakUids ?? []).length;
  return `${cls.courseName} · ${cls.labName} · ${students} praktikan · ${aspraks}/2 Asprak`;
}

const TITLE: Record<ManageKind, string> = {
  labs: 'Ruangan lab',
  courses: 'Mata kuliah',
  classes: 'Kelas praktikum',
};

const SUBTITLE: Record<ManageKind, string> = {
  labs: 'Daftar ruangan laboratorium fisik dan koordinat geofence',
  courses: 'Daftar master mata kuliah praktikum',
  classes: 'Daftar kelas praktikum aktif dan terarsip',
};

const CREATE_ROUTE: Record<
  ManageKind,
  '/aslab/lab-form' | '/aslab/course-form' | '/aslab/class-form'
> = {
  labs: '/aslab/lab-form',
  courses: '/aslab/course-form',
  classes: '/aslab/class-form',
};

const ARCHIVE_ACTION: Record<ManageKind, 'archiveLab' | 'archiveCourse' | 'archiveClass'> = {
  labs: 'archiveLab',
  courses: 'archiveCourse',
  classes: 'archiveClass',
};

const ID_KEY: Record<ManageKind, 'labId' | 'courseId' | 'classId'> = {
  labs: 'labId',
  courses: 'courseId',
  classes: 'classId',
};

export function AslabMasterList({ kind }: { kind: ManageKind }) {
  const insets = useSafeAreaInsets();
  const { uid, managedLabs, courses, classes, retry } = useManagement({
    ownedLabs: kind === 'labs',
    courses: kind === 'courses',
    classes: kind === 'classes' || kind === 'courses',
  });
  const classCountByCourse = new Map<string, number>();
  if (kind === 'courses') {
    for (const cls of classes.data ?? []) {
      if (cls.status === 'active') {
        classCountByCourse.set(cls.courseId, (classCountByCourse.get(cls.courseId) ?? 0) + 1);
      }
    }
  }
  const [action, setAction] = useState<Action | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [newOwner, setNewOwner] = useState('');
  const task = useManagementAction();

  const source = kind === 'labs' ? managedLabs : kind === 'courses' ? courses : classes;
  const items = (source.data ?? []) as Item[];

  function selectAction(item: Item, process: Action['process']) {
    setAction({ item, process });
    setNewOwner('');
    if (process === 'transfer') {
      setStaff([]);
      void task.run(async () =>
        setStaff((await lookupStaff('aslab')).filter((person) => person.uid !== uid)),
      );
    }
  }

  async function confirm() {
    if (!action) return;
    const success = await task.run(async () => {
      if (action.process === 'archive') {
        await mutate(ARCHIVE_ACTION[kind], { [ID_KEY[kind]]: action.item.id });
      } else if (kind !== 'classes') {
        await transferMaster(kind, action.item.id, newOwner);
      }
    });
    if (success) setAction(null);
  }

  return (
    <View style={local.root}>
      <Page detail title={TITLE[kind]} subtitle={SUBTITLE[kind]} backdrop="topo">
        <Feedback {...source} retry={retry} />
        {!source.loading && !source.error && !items.length ? (
          <Card title={`Belum ada ${TITLE[kind].toLowerCase()}.`} />
        ) : null}
        {sortByName<Item>(items).map((item, idx) => {
          const indexLabel = String(idx + 1).padStart(2, '0');
          const active = item.status === 'active';
          return (
            <View key={item.id} style={local.itemCard}>
              <View style={local.itemHeader}>
                <View style={local.titleRow}>
                  <Text style={local.indexPill}>{indexLabel}</Text>
                  <Text style={local.itemName} numberOfLines={1}>
                    {item.name}
                  </Text>
                </View>
                <Text style={active ? local.statusActive : local.statusArchived}>
                  {active ? 'Aktif' : 'Diarsipkan'}
                </Text>
              </View>
              <Text style={local.itemMeta} numberOfLines={2}>
                {formatItemMeta(kind, item, classCountByCourse)}
              </Text>

              <View style={local.actionRow}>
                {kind === 'classes' ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Buka detail kelas ${item.name}`}
                    onPress={() =>
                      router.push({ pathname: '/aslab/class-detail', params: { id: item.id } })
                    }
                    style={({ pressed }) => [local.btnPrimary, pressed && styles.pressed]}
                  >
                    <Text style={local.btnPrimaryText}>Detail</Text>
                  </Pressable>
                ) : null}
                {active ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Ubah ${item.name}`}
                      onPress={() =>
                        router.push({ pathname: CREATE_ROUTE[kind], params: { id: item.id } })
                      }
                      style={({ pressed }) => [local.btnOutline, pressed && styles.pressed]}
                    >
                      <Text style={local.btnOutlineText}>Ubah</Text>
                    </Pressable>
                    {kind !== 'classes' ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Alih kelola ${item.name}`}
                        onPress={() => selectAction(item, 'transfer')}
                        style={({ pressed }) => [local.btnOutline, pressed && styles.pressed]}
                      >
                        <Text style={local.btnOutlineText}>Alih kelola</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Arsipkan ${item.name}`}
                      onPress={() => selectAction(item, 'archive')}
                      style={({ pressed }) => [local.btnDanger, pressed && styles.pressed]}
                    >
                      <Text style={local.btnDangerText}>Arsipkan</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
            </View>
          );
        })}
        <View style={{ height: 84 }} />
        {action ? (
          <Confirm
            title={action.process === 'archive' ? 'Arsipkan data?' : 'Alihkan pengelolaan?'}
            subtitle={action.item.name}
            danger={action.process === 'archive'}
            onCancel={() => {
              if (!task.busy) setAction(null);
            }}
          >
            {action.process === 'transfer' ? (
              <OptionPicker
                label="Pilih Aslab tujuan"
                selected={newOwner}
                onSelect={setNewOwner}
                choices={staff.map((person) => ({ id: person.uid, label: person.displayName }))}
              />
            ) : null}
            <AuthError message={task.error} />
            <AuthButton
              title={action.process === 'archive' ? 'Arsipkan' : 'Alihkan'}
              variant={action.process === 'archive' ? 'danger' : 'primary'}
              busy={task.busy}
              disabled={action.process === 'transfer' && !newOwner}
              onPress={() => void confirm()}
            />
          </Confirm>
        ) : null}
      </Page>

      <View style={[local.stickyFooter, { paddingBottom: Math.max(insets.bottom + 12, 16) }]}>
        <AuthButton
          title={`+ Tambah ${TITLE[kind].toLowerCase()}`}
          onPress={() => router.push(CREATE_ROUTE[kind])}
        />
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: BrandColors.pageBackground,
  },
  itemCard: {
    backgroundColor: BrandColors.paper,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: BrandColors.line,
    padding: 15,
    gap: 12,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  indexPill: {
    fontSize: 11,
    fontWeight: '800',
    color: BrandColors.ink,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  itemName: {
    flex: 1,
    fontSize: 16,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  itemMeta: {
    fontSize: 12,
    lineHeight: 17,
    color: BrandColors.muted,
    marginTop: -4,
  },
  statusActive: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  statusArchived: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.muted,
    backgroundColor: BrandColors.pageBackground,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  btnPrimary: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: BrandColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  btnPrimaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.paper,
  },
  btnOutline: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  btnOutlineText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  btnDanger: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: BrandColors.danger,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  btnDangerText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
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
});
