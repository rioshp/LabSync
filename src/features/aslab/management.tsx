import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandColors } from '@/constants/theme';
import { useLive } from '@/features/participation/data';
import { Card, Page, styles } from '@/features/participation/ui';
import { PRACTICUM_POLICY_PATH, type PracticumPolicy } from '@/lib/practicum-policy';
import { useManagement } from './management-data';

const BULK_ITEMS = [
  {
    title: 'Bulk kelas',
    subtitle: 'Impor kelas sekaligus berdasarkan 1 mata kuliah',
    route: '/aslab/bulk-kelas',
  },
  {
    title: 'Bulk praktikan',
    subtitle: 'Impor dan distribusikan NIM praktikan ke kelas',
    route: '/aslab/bulk-praktikan',
  },
  {
    title: 'Bulk Asprak',
    subtitle: 'Penugasan massal Asprak (maks. 2 per kelas)',
    route: '/aslab/bulk-asprak',
  },
] as const;

export default function AslabManagement() {
  const { uid, managedLabs, courses, classes } = useManagement({
    ownedLabs: true,
    courses: true,
    classes: true,
  });
  const policy = useLive<PracticumPolicy>(
    uid,
    uid ? { kind: 'doc', path: PRACTICUM_POLICY_PATH } : null,
  );

  const activeLabs = (managedLabs.data ?? []).filter((item) => item.status === 'active').length;
  const activeCourses = (courses.data ?? []).filter((item) => item.status === 'active').length;
  const activeClasses = (classes.data ?? []).filter((item) => item.status === 'active').length;
  const policyBadge = policy.data
    ? `${policy.data.radiusMeters}m · ${policy.data.gracePeriodMinutes}m`
    : 'Global';

  const masterTiles = [
    {
      index: '01',
      title: 'Ruangan lab',
      subtitle: 'Koordinat & geofence',
      badge: `${activeLabs} aktif`,
      route: '/aslab/ruangan-lab',
    },
    {
      index: '02',
      title: 'Mata kuliah',
      subtitle: 'Master mata kuliah',
      badge: `${activeCourses} aktif`,
      route: '/aslab/mata-kuliah',
    },
    {
      index: '03',
      title: 'Kelas praktikum',
      subtitle: 'Peserta & Asprak',
      badge: `${activeClasses} aktif`,
      route: '/aslab/kelas-list',
    },
    {
      index: '04',
      title: 'Kebijakan',
      subtitle: 'Radius, toleransi & denda',
      badge: policyBadge,
      route: '/aslab/policy',
    },
  ] as const;

  return (
    <Page tabScreen backdrop="topo">
      <Text style={local.sectionLabel}>MASTER DATA & KEBIJAKAN</Text>
      <View style={local.grid}>
        {masterTiles.map((item) => (
          <Pressable
            key={item.route}
            accessibilityRole="button"
            onPress={() => router.push(item.route as never)}
            style={({ pressed }) => [local.bentoTile, pressed && styles.pressed]}
          >
            <View style={local.tileTop}>
              <Text style={local.tileIndex}>{item.index}</Text>
              <Text style={local.tileBadge}>{item.badge}</Text>
            </View>
            <Text style={local.tileTitle}>{item.title}</Text>
            <Text style={local.tileSub}>{item.subtitle}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={local.sectionLabel}>IMPOR MASSAL CSV (3 TEMPLATE TERPISAH)</Text>
      <Card title="Impor CSV">
        <View style={local.bulkList}>
          {BULK_ITEMS.map((item) => (
            <Pressable
              key={item.route}
              accessibilityRole="button"
              onPress={() => router.push(item.route as never)}
              style={({ pressed }) => [local.bulkRow, pressed && styles.pressed]}
            >
              <View style={local.bulkText}>
                <Text style={local.bulkTitle}>{item.title}</Text>
                <Text style={styles.muted}>{item.subtitle}</Text>
              </View>
              <View style={local.openPill}>
                <Text style={local.openPillText}>Buka</Text>
              </View>
            </Pressable>
          ))}
        </View>
      </Card>
    </Page>
  );
}

const local = StyleSheet.create({
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: BrandColors.muted,
    marginTop: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  bentoTile: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: BrandColors.paper,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: BrandColors.line,
    padding: 14,
    gap: 6,
  },
  tileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  tileIndex: {
    fontSize: 11,
    fontWeight: '800',
    color: BrandColors.muted,
  },
  tileBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  tileTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  tileSub: {
    fontSize: 12,
    color: BrandColors.muted,
    lineHeight: 16,
  },
  bulkList: {
    gap: 10,
  },
  bulkRow: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
  },
  bulkText: {
    flex: 1,
    gap: 2,
  },
  bulkTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  openPill: {
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  openPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
  },
});
