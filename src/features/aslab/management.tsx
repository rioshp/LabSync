import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { Card, Page, styles } from '@/features/participation/ui';

type Item = { id: string; name: string; status: 'active' | 'archived' };
type ManageKind = 'labs' | 'courses' | 'classes';
type Action = { item: Item; kind: ManageKind; process: 'archive' | 'transfer' };
const title = { labs: 'Ruangan lab', courses: 'Mata kuliah', classes: 'Kelas praktikum' };
const createRoute = {
  labs: '/aslab/lab-form',
  courses: '/aslab/course-form',
  classes: '/aslab/class-form',
} as const;
const archiveAction = {
  labs: 'archiveLab',
  courses: 'archiveCourse',
  classes: 'archiveClass',
} as const;
const idKey = { labs: 'labId', courses: 'courseId', classes: 'classId' } as const;

export default function AslabManagement() {
  const { uid, managedLabs, courses, classes, retry } = useManagement({
    ownedLabs: true,
    courses: true,
    classes: true,
  });
  const [kind, setKind] = useState<ManageKind>('labs');
  const [action, setAction] = useState<Action | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [newOwner, setNewOwner] = useState('');
  const task = useManagementAction();

  const source = kind === 'labs' ? managedLabs : kind === 'courses' ? courses : classes;
  const items = source.data ?? [];

  function selectAction(item: Item, process: Action['process']) {
    setAction({ item, kind, process });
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
        await mutate(archiveAction[action.kind], { [idKey[action.kind]]: action.item.id });
      } else if (action.kind !== 'classes') {
        await transferMaster(action.kind, action.item.id, newOwner);
      }
    });
    if (success) setAction(null);
  }

  return (
    <Page tabScreen backdrop="topo">
      <Card title="Pengelolaan praktikum">
        <View accessibilityRole="tablist" style={{ gap: 6 }}>
          {(Object.keys(title) as ManageKind[]).map((tab) => (
            <AuthButton
              key={tab}
              title={title[tab]}
              variant={tab === kind ? 'primary' : 'outline'}
              onPress={() => setKind(tab)}
            />
          ))}
        </View>
        <AuthButton
          title={`Tambah ${title[kind].toLowerCase()}`}
          onPress={() => router.push(createRoute[kind])}
        />
        <AuthButton
          title="Kebijakan presensi"
          variant="outline"
          onPress={() => router.push('/aslab/policy')}
        />
      </Card>
      <Card title="Impor CSV">
        <AuthButton
          title="Bulk kelas"
          variant="outline"
          onPress={() => router.push('/aslab/bulk-kelas')}
        />
        <AuthButton
          title="Bulk praktikan"
          variant="outline"
          onPress={() => router.push('/aslab/bulk-praktikan')}
        />
        <AuthButton
          title="Bulk Asprak"
          variant="outline"
          onPress={() => router.push('/aslab/bulk-asprak')}
        />
      </Card>
      <Feedback {...source} retry={retry} />
      {!source.loading && !source.error && !items.length ? <Card title="Belum ada data." /> : null}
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
                  router.push({ pathname: createRoute[kind], params: { id: item.id } })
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

const local = StyleSheet.create({
  list: {
    gap: 10,
  },
  menuRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
  },
  menuText: {
    flex: 1,
    gap: 2,
  },
  menuTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  chevron: {
    fontSize: 22,
    fontWeight: '700',
    color: BrandColors.muted,
    lineHeight: 24,
  },
});
