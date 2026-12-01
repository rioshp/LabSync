import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { AuthButton, AuthError } from '@/components/auth-screen';
import { Card, Confirm, Feedback, Page, styles } from '@/features/participation/ui';
import { mutate } from '@/lib/mutations';
import { lookupStaff, transferMaster, type Staff } from '@/lib/staff';
import { sortByName, useManagement } from './management-data';
import { OptionPicker, useManagementAction } from './management-ui';

export type ManageKind = 'labs' | 'courses' | 'classes';

type Item = { id: string; name: string; status: 'active' | 'archived' };
type Action = { item: Item; process: 'archive' | 'transfer' };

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

const CREATE_ROUTE: Record<ManageKind, '/aslab/lab-form' | '/aslab/course-form' | '/aslab/class-form'> = {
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
  const { uid, managedLabs, courses, classes, retry } = useManagement({
    ownedLabs: kind === 'labs',
    courses: kind === 'courses',
    classes: kind === 'classes',
  });
  const [action, setAction] = useState<Action | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [newOwner, setNewOwner] = useState('');
  const task = useManagementAction();

  const source = kind === 'labs' ? managedLabs : kind === 'courses' ? courses : classes;
  const items = source.data ?? [];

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
    <Page detail title={TITLE[kind]} subtitle={SUBTITLE[kind]} backdrop="topo">
      <AuthButton
        title={`Tambah ${TITLE[kind].toLowerCase()}`}
        onPress={() => router.push(CREATE_ROUTE[kind])}
      />
      <Feedback {...source} retry={retry} />
      {!source.loading && !source.error && !items.length ? (
        <Card title={`Belum ada ${TITLE[kind].toLowerCase()}.`} />
      ) : null}
      {sortByName<Item>(items).map((item) => (
        <Card key={item.id} title={item.name}>
          <Text style={styles.muted}>{item.status === 'active' ? 'Aktif' : 'Diarsipkan'}</Text>
          {kind === 'classes' ? (
            <AuthButton
              title="Buka detail kelas"
              variant="outline"
              onPress={() =>
                router.push({ pathname: '/aslab/class-detail', params: { id: item.id } })
              }
            />
          ) : null}
          {item.status === 'active' ? (
            <>
              <AuthButton
                title="Ubah"
                variant="outline"
                onPress={() =>
                  router.push({ pathname: CREATE_ROUTE[kind], params: { id: item.id } })
                }
              />
              {kind !== 'classes' ? (
                <AuthButton
                  title="Alih kelola Aslab"
                  variant="outline"
                  onPress={() => selectAction(item, 'transfer')}
                />
              ) : null}
              <AuthButton
                title="Arsipkan"
                variant="danger"
                onPress={() => selectAction(item, 'archive')}
              />
            </>
          ) : null}
        </Card>
      ))}
      {action ? (
        <Confirm
          title={action.process === 'archive' ? 'Arsipkan data?' : 'Alihkan pengelolaan?'}
          subtitle={action.item.name}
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
            busy={task.busy}
            disabled={action.process === 'transfer' && !newOwner}
            onPress={() => void confirm()}
          />
        </Confirm>
      ) : null}
    </Page>
  );
}
