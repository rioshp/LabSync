import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { Card, Page, styles } from '@/features/participation/ui';

const MENU_ITEMS = [
  {
    title: 'Ruangan lab',
    subtitle: 'Kelola ruangan laboratorium fisik dan titik koordinat geofence',
    route: '/aslab/ruangan-lab',
  },
  {
    title: 'Mata kuliah',
    subtitle: 'Kelola master mata kuliah yang menaungi kelas praktikum',
    route: '/aslab/mata-kuliah',
  },
  {
    title: 'Kelas praktikum',
    subtitle: 'Kelola daftar kelas, peserta, penugasan Asprak, dan sesi',
    route: '/aslab/kelas-list',
  },
  {
    title: 'Kebijakan presensi',
    subtitle: 'Atur radius geofence, grace period, dan nominal denda global',
    route: '/aslab/policy',
  },
] as const;

export default function AslabManagement() {
  return (
    <Page tabScreen backdrop="topo">
      <Card title="Pengelolaan praktikum">
        <View style={local.list}>
          {MENU_ITEMS.map((item) => (
            <Pressable
              key={item.route}
              accessibilityRole="button"
              onPress={() => router.push(item.route as never)}
              style={({ pressed }) => [local.menuRow, pressed && styles.pressed]}
            >
              <View style={local.menuText}>
                <Text style={local.menuTitle}>{item.title}</Text>
                <Text style={styles.muted}>{item.subtitle}</Text>
              </View>
              <Text style={local.chevron}>›</Text>
            </Pressable>
          ))}
        </View>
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
